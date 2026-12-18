import { prisma } from "@/src/lib/db";
import { hashInviteToken } from "@/src/lib/invite";
import { shareInviteSelect } from "@/src/features/invites/share";
import { evaluateReleaseAccess } from "@/src/lib/access";
import type { Prisma } from "@prisma/client";
import { releaseAnalyticsClaimScope, summarizeClaims, summarizeIdentities } from "@/src/lib/analytics";

export async function getBuilderDashboard(userId: string) {
  const [
    projects,
    claimRows,
    downloads,
    uniqueDownloaderRows,
    uniqueViewRows,
    feedback,
    retainedProjectCount,
    retainedReleaseCount,
  ] = await Promise.all([
    prisma.appProject.findMany({
      where: { ownerId: userId, deletedAt: null },
      include: {
        releases: {
          where: { deletedAt: null },
          include: {
            accessPolicy: { select: { requireInviteAcceptance: true, testerGroupId: true, allowPreviousReleases: true } },
            _count: { select: { downloadEvents: true, feedbackReports: true } },
          },
          orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
        },
        inviteLinks: { select: shareInviteSelect, where: { revokedAt: null }, orderBy: { createdAt: "desc" } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.inviteClaim.findMany({
      where: { inviteLink: { project: { ownerId: userId } } },
      select: { userId: true, grantedAt: true, revokedAt: true },
    }),
    prisma.downloadEvent.count({
      where: {
        release: {
          project: {
            ownerId: userId,
          },
        },
      },
    }),
    prisma.downloadEvent.findMany({
      where: { userId: { not: null }, release: { project: { ownerId: userId } } },
      distinct: ["userId"],
      select: { userId: true, user: { select: { isAnonymous: true } } },
    }),
    prisma.releaseViewEvent.findMany({
      where: { userId: { not: null }, release: { project: { ownerId: userId } } },
      distinct: ["releaseId", "userId"],
      select: { releaseId: true, userId: true, user: { select: { isAnonymous: true } } },
    }),
    prisma.feedbackReport.count({
      where: {
        release: {
          project: {
            ownerId: userId,
          },
        },
      },
    }),
    prisma.appProject.count({ where: { ownerId: userId } }),
    prisma.release.count({ where: { project: { ownerId: userId } } }),
  ]);
  const downloaders = summarizeIdentities(uniqueDownloaderRows);

  return {
    projects,
    stats: {
      projectCount: projects.length,
      releaseCount: projects.reduce((count, project) => count + project.releases.length, 0),
      ...summarizeClaims(claimRows),
      uniqueViews: uniqueViewRows.length,
      viewers: summarizeIdentities(uniqueViewRows),
      uniqueDownloaders: downloaders.total,
      downloaders,
      downloads,
      feedback,
      retainedProjectCount,
      retainedReleaseCount,
    },
  };
}

export async function getProjectForOwner(slug: string, userId: string) {
  return prisma.appProject.findFirst({
    where: {
      slug,
      ownerId: userId,
      deletedAt: null,
    },
    include: {
      testerGroups: {
        include: {
          memberships: {
            where: { revokedAt: null },
            include: { user: { select: { email: true } } },
          },
        },
        orderBy: { name: "asc" },
      },
      inviteLinks: {
        select: {
          ...shareInviteSelect,
          release: { select: { versionName: true } },
          testerGroup: { select: { name: true } },
          inviteClaims: { select: { grantedAt: true } },
        },
        orderBy: { createdAt: "desc" },
      },
      testerAccesses: {
        include: { user: { select: { email: true } } },
        orderBy: { updatedAt: "desc" },
      },
      releases: {
        where: { deletedAt: null },
        select: {
          id: true, versionName: true, versionCode: true, createdAt: true, status: true, deletedAt: true, projectId: true,
          buildAsset: { select: { fileSizeBytes: true } },
          accessPolicy: { select: { requireInviteAcceptance: true, testerGroupId: true, allowPreviousReleases: true } },
          feedbackReports: {
            select: { id: true, title: true, description: true, status: true, createdAt: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 3,
          },
          _count: { select: { feedbackReports: true, downloadEvents: true } },
        },
        orderBy: { publishedAt: "desc" },
      },
    },
  });
}

export async function getReleaseForOwner(slug: string, releaseId: string, userId: string) {
  const release = await prisma.release.findFirst({
    where: {
      id: releaseId,
      deletedAt: null,
      project: {
        slug,
        ownerId: userId,
        deletedAt: null,
      },
    },
    include: {
      project: {
        include: {
          testerGroups: { orderBy: { name: "asc" } },
          releases: { where: { deletedAt: null }, select: { id: true } },
          inviteLinks: { select: shareInviteSelect, orderBy: { createdAt: "desc" } },
        },
      },
      buildAsset: true,
      accessPolicy: {
        include: {
          walletEntries: true,
          testerGroup: true,
        },
      },
      feedbackReports: {
        orderBy: { createdAt: "desc" },
        include: {
          user: true,
        },
      },
      downloadEvents: { include: { user: { select: { isAnonymous: true } } } },
      releaseViewEvents: { include: { user: { select: { isAnonymous: true } } } },
      inviteLinks: {
        include: {
          inviteClaims: true,
        },
      },
    },
  });
  if (!release) return null;

  const claims = await prisma.inviteClaim.findMany({
    where: releaseAnalyticsClaimScope(release),
    select: { userId: true, grantedAt: true, revokedAt: true },
  });
  return {
    ...release,
    analytics: {
      ...summarizeClaims(claims),
      viewers: summarizeIdentities(release.releaseViewEvents),
      downloaders: summarizeIdentities(release.downloadEvents),
    },
  };
}

export function getInvitePreview(token: string, userId?: string) {
  return findInvitePreview({ tokenHash: hashInviteToken(token) }, userId);
}

async function findInvitePreview(identity: { tokenHash: string } | { id: string }, userId?: string) {
  const policyPreview = { select: { requireLinkedWallet: true, requireVerifiedSeeker: true, _count: { select: { walletEntries: true } } } } as const;
  const invite = await prisma.inviteLink.findFirst({
    where: {
      ...identity,
      revokedAt: null,
      AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }],
      project: { deletedAt: null },
      OR: [{ releaseId: null }, { release: { deletedAt: null, status: "PUBLISHED" } }],
      ...(userId ? {
        NOT: [
          { project: { testerAccesses: { some: { userId, revokedAt: { not: null } } } } },
          { testerGroup: { memberships: { some: { userId, revokedAt: { not: null } } } } },
          { inviteClaims: { some: { userId, revokedAt: { not: null } } } },
        ],
      } : {}),
    },
    select: {
      id: true, expiresAt: true, maxUses: true,
      _count: { select: { inviteClaims: { where: { grantedAt: { not: null } } } } },
      inviteClaims: userId ? { where: { userId, grantedAt: { not: null }, revokedAt: null }, select: { grantedAt: true }, take: 1 } : false,
      project: { select: {
        id: true, name: true, description: true, publisherName: true,
        releases: { where: { status: "PUBLISHED", deletedAt: null }, select: { accessPolicy: policyPreview } },
      } },
      release: { select: { id: true, projectId: true, versionName: true, status: true, accessPolicy: policyPreview,
        buildAsset: { select: { fileSizeBytes: true } } } },
      testerGroup: { select: { projectId: true } },
    },
  });
  if (!invite || (invite.release && invite.release.projectId !== invite.project.id) ||
    (invite.testerGroup && invite.testerGroup.projectId !== invite.project.id)) return null;

  if (invite.maxUses !== null && invite._count.inviteClaims >= invite.maxUses) {
    const existingAccess = userId && invite.inviteClaims?.length;
    return {
      isFull: true as const,
      destination: existingAccess ? (invite.release ? `/tester/releases/${invite.release.id}` : "/tester") : null,
    };
  }
  return { isFull: false as const, id: invite.id, expiresAt: invite.expiresAt, project: invite.project, release: invite.release };
}

// Only called after verifying the image-specific signature. Recheck the invite
// on each new fetch, including capacity and release/project ownership.
export async function getInviteArtwork(inviteId: string, mediaId: string) {
  const invite = await findInvitePreview({ id: inviteId });
  if (!invite || invite.isFull) return null;
  return prisma.projectMedia.findFirst({
    where: {
      id: mediaId, projectId: invite.project.id, status: "READY", deletedAt: null,
      kind: { in: ["ICON", "BANNER"] }, project: { deletedAt: null },
    },
    select: { storageKey: true, fileSizeBytes: true },
  });
}

export async function getAccessibleReleasesForUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      wallets: true,
      testerMemberships: true,
      testerAccesses: true,
      inviteClaims: {
        include: {
          inviteLink: { include: { _count: shareInviteSelect._count, release: { include: { accessPolicy: true } } } },
        },
      },
      deviceProfiles: {
        orderBy: { capturedAt: "desc" },
        take: 1,
      },
    },
  });
  if (!user) return [];

  const revokedProjects = user.testerAccesses.filter((access) => access.revokedAt).map((access) => access.projectId);
  const activeGroups = user.testerMemberships.filter((membership) => !membership.revokedAt)
    .flatMap((membership) => membership.testerGroupId ? [membership.testerGroupId] : []);
  const candidates: Prisma.ReleaseWhereInput[] = user.inviteClaims.filter((claim) => !claim.revokedAt).map((claim) => {
    const invite = claim.inviteLink;
    if (!invite.releaseId) return { projectId: invite.projectId };
    if (claim.grantedAt && invite.release?.accessPolicy?.allowPreviousReleases) {
      return { projectId: invite.projectId, OR: [{ id: invite.releaseId }, { publishedAt: { lte: invite.release.publishedAt } }] };
    }
    return { projectId: invite.projectId, id: invite.releaseId };
  });
  candidates.push({ accessPolicy: {
    requireInviteAcceptance: false,
    AND: [
      { OR: [{ testerGroupId: null }, { testerGroupId: { in: activeGroups } }] },
      { OR: [{ walletEntries: { none: {} } }, { walletEntries: { some: { address: { in: user.wallets.map(({ address }) => address) } } } }] },
    ],
  } });

  const findPage = (cursor?: { publishedAt: Date; id: string }) => prisma.release.findMany({
    where: {
      status: "PUBLISHED",
      deletedAt: null,
      projectId: { notIn: revokedProjects },
      project: { deletedAt: null },
      AND: [
        { OR: candidates },
        ...(cursor ? [{ OR: [{ publishedAt: { lt: cursor.publishedAt } }, { publishedAt: cursor.publishedAt, id: { lt: cursor.id } }] }] : []),
      ],
    },
    include: {
      project: true,
      buildAsset: true,
      accessPolicy: {
        include: { walletEntries: true },
      },
    },
    orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
    take: 100,
  });

  const accessibleReleases: Awaited<ReturnType<typeof findPage>> = [];
  let cursor: { publishedAt: Date; id: string } | undefined;
  // Bound each fetch, not the result: never silently hide an older eligible build.
  for (;;) {
    const releases = await findPage(cursor);
    for (const release of releases) {
      if (!release.accessPolicy) continue;

      const decision = evaluateReleaseAccess({
        policy: release.accessPolicy,
        testerMemberships: user.testerMemberships,
        inviteClaims: user.inviteClaims,
        wallets: user.wallets,
        deviceProfile: user.deviceProfiles[0] ?? null,
        releaseId: release.id,
        projectId: release.projectId,
        releasePublishedAt: release.publishedAt,
        testerAccessRevoked: user.testerAccesses.some(
          (access) => access.projectId === release.projectId && Boolean(access.revokedAt),
        ),
      });

      if (decision.canViewMetadata) accessibleReleases.push(release);
    }
    if (releases.length < 100) break;
    cursor = releases[releases.length - 1];
  }

  return accessibleReleases;
}

export async function getTesterIdentity(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    include: {
      wallets: {
        orderBy: [{ isPrimary: "desc" }, { verifiedAt: "desc" }],
      },
      deviceProfiles: {
        orderBy: { capturedAt: "desc" },
        take: 1,
      },
    },
  });
}

export async function getTesterRelease(releaseId: string, userId: string) {
  const [user, release] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      include: {
        wallets: true,
        testerMemberships: true,
        testerAccesses: true,
        inviteClaims: {
          include: {
            inviteLink: { include: { _count: shareInviteSelect._count, release: { include: { accessPolicy: true } } } },
          },
        },
        deviceProfiles: {
          orderBy: { capturedAt: "desc" },
          take: 1,
        },
      },
    }),
    prisma.release.findFirst({
      where: { id: releaseId, status: "PUBLISHED", deletedAt: null, project: { deletedAt: null } },
      include: {
        project: true,
        buildAsset: true,
        accessPolicy: {
          include: {
            walletEntries: true,
          },
        },
      },
    }),
  ]);

  if (!user || !release?.accessPolicy) {
    return null;
  }

  const decision = evaluateReleaseAccess({
    policy: release.accessPolicy,
    testerMemberships: user.testerMemberships,
    inviteClaims: user.inviteClaims,
    wallets: user.wallets,
    deviceProfile: user.deviceProfiles[0] ?? null,
    releaseId: release.id,
    projectId: release.projectId,
    releasePublishedAt: release.publishedAt,
    testerAccessRevoked: user.testerAccesses.some(
      (access) => access.projectId === release.projectId && Boolean(access.revokedAt),
    ),
  });

  return {
    release,
    user,
    decision,
  };
}

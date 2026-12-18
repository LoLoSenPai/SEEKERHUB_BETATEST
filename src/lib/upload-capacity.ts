type StorageLimits = {
  maxApkBytes: bigint;
  maxStorageBytes: bigint;
  usedStorageBytes: bigint;
  reservedStorageBytes: bigint;
};

export function uploadCapacity(profile: StorageLimits) {
  const remaining = profile.maxStorageBytes - profile.usedStorageBytes - profile.reservedStorageBytes;
  const freeBytes = remaining > 0n ? remaining : 0n;
  const effectiveBytes = freeBytes / 2n;
  return {
    freeBytes,
    effectiveBytes: effectiveBytes < profile.maxApkBytes ? effectiveBytes : profile.maxApkBytes,
  };
}

export function activeUploadFilter(userId: string, now = new Date()) {
  return { userId, completedAt: null, reservationReleasedAt: null, expiresAt: { gt: now } };
}

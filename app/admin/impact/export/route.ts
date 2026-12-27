import { getImpact } from "@/src/features/impact/queries";
import { impactCsv } from "@/src/features/impact/report";
import { requireAdminSession } from "@/src/lib/session";

export async function GET(request: Request) {
  await requireAdminSession();
  const report = await getImpact(new URL(request.url).searchParams.get("days"));
  const { today, days } = report.period;
  return new Response(impactCsv(report), { headers: {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="seekerhub-impact-${today}-${days}d.csv"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}

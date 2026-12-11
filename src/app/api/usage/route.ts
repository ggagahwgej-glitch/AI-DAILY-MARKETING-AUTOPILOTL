import { PROVIDERS } from '@/lib/providers/registry';
import { readDB, monthStr, todayStr } from '@/lib/store';
import { ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

/**
 * GET /api/usage — free-resource usage for the AI Resource Manager dashboard:
 * per-provider daily/monthly call counts, cost class, watermark + limits info.
 */
export async function GET() {
  const db = await readDB();
  const today = todayStr();
  const month = monthStr();
  return ok({
    strictFreeMode: db.settings.strictFreeMode,
    watermarkPolicy: db.settings.watermarkPolicy,
    today,
    month,
    providers: PROVIDERS.map((info) => {
      const usage = db.usage[info.id] ?? { daily: {}, monthly: {} };
      return {
        id: info.id,
        name: info.name,
        category: info.category,
        cost: info.cost,
        watermark: info.watermark,
        resolutionLimits: info.resolutionLimits,
        commercialUse: info.commercialUse,
        rateLimits: info.rateLimits,
        accessNotes: info.accessNotes,
        manualOnly: info.manualOnly ?? false,
        todayCount: usage.daily[today] ?? 0,
        monthCount: usage.monthly[month] ?? 0,
        dailyHistory: usage.daily,
        monthlyHistory: usage.monthly,
        state: db.providers[info.id] ?? null,
      };
    }),
    totals: {
      todayCalls: Object.values(db.usage).reduce((acc, u) => acc + (u.daily[today] ?? 0), 0),
      monthCalls: Object.values(db.usage).reduce((acc, u) => acc + (u.monthly[month] ?? 0), 0),
    },
  });
}

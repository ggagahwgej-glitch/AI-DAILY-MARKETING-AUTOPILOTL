import { readDB, updateDB } from '@/lib/store';
import { buildUtmUrl, createCampaign, generateInsights, updateCampaignMetrics, defaultUtm } from '@/lib/analytics';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  const db = await readDB();
  const insights = await generateInsights();
  return ok({
    analytics: db.analytics,
    campaigns: db.campaigns,
    shortLinks: db.shortLinks,
    events: db.events.slice(-100),
    insights,
  });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    action: 'config' | 'campaign' | 'metrics' | 'preview-utm';
    ga4PropertyId?: string;
    gscSiteUrl?: string;
    campaign?: {
      promotionId?: string | null;
      productId?: string;
      platform: string;
      utm: { source: string; medium: string; campaign: string; content: string; term: string };
    };
    campaignId?: string;
    metrics?: { impressions?: number | null; clicks?: number | null; visits?: number | null; notes?: string };
  };

  const db = await readDB();

  switch (body.action) {
    case 'config': {
      await updateDB((d) => {
        if (body.ga4PropertyId !== undefined) d.analytics.ga4PropertyId = body.ga4PropertyId;
        if (body.gscSiteUrl !== undefined) d.analytics.gscSiteUrl = body.gscSiteUrl;
        return undefined;
      });
      return ok({ message: 'Analytics integrations saved.' });
    }
    case 'preview-utm': {
      if (!body.campaign) return fail('utm required');
      const base = db.website.ctaUrl || db.website.url;
      return ok({ url: buildUtmUrl(base, body.campaign.utm) });
    }
    case 'campaign': {
      if (!body.campaign) return fail('campaign required');
      const product = db.products.find((p) => p.id === body.campaign!.productId) ?? null;
      const base = db.website.ctaUrl || db.website.url;
      if (!base) return fail('Set your website or CTA URL first');
      const campaign = await createCampaign({
        promotionId: body.campaign.promotionId ?? null,
        product,
        productName: product?.name ?? 'product',
        platform: body.campaign.platform,
        base,
        utm: body.campaign.utm,
      });
      return ok({
        message: `Tracked campaign link created. Short link: /r/${campaign.shortCode} — clicks are counted automatically.`,
        campaign,
      });
    }
    case 'metrics': {
      if (!body.campaignId) return fail('campaignId required');
      const res = await updateCampaignMetrics(body.campaignId, body.metrics ?? {});
      return ok(res);
    }
    default:
      return fail('Unknown action');
  }
}

export async function PUT(req: Request) {
  const body = (await req.json()) as { productId?: string; platform?: string };
  const db = await readDB();
  const product = db.products.find((p) => p.id === body.productId) ?? null;
  const utm = defaultUtm(db.website, product?.name ?? 'product', body.platform ?? 'instagram');
  return ok({ utm });
}

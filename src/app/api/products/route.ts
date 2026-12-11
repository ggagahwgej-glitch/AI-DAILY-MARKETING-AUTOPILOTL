import { readDB, updateDB } from '@/lib/store';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const q = (searchParams.get('q') ?? '').trim().toLowerCase();
  const db = await readDB();
  let products = db.products;
  if (q) {
    products = products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.category ?? '').toLowerCase().includes(q) ||
        (p.brand ?? '').toLowerCase().includes(q) ||
        p.url.toLowerCase().includes(q),
    );
  }
  return ok({ products, total: db.products.length });
}

export async function DELETE(req: Request) {
  const { id } = (await req.json()) as { id: string };
  await updateDB((db) => {
    db.products = db.products.filter((p) => p.id !== id);
    db.website.totalProducts = db.products.length;
    return undefined;
  });
  return ok({ message: 'Product removed from catalogue.' });
}

export async function PUT(req: Request) {
  const body = (await req.json()) as { id: string; name?: string; category?: string; description?: string };
  return updateDB((db) => {
    const p = db.products.find((x) => x.id === body.id);
    if (!p) return fail('Product not found');
    if (body.name !== undefined) p.name = body.name;
    if (body.category !== undefined) p.category = body.category;
    if (body.description !== undefined) p.description = body.description;
    return ok({ message: 'Product updated.' });
  });
}

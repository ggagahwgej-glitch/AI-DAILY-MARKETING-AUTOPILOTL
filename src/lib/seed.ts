import type { Product, WebsiteConfig } from './types';

// ─────────────────────────────────────────────────────────────────────────────
// DIRECT CONNECTION SEED — machiavelli-in.vercel.app
//
// The app boots already connected to the owner's website with its real
// catalogue: product data below is taken VERBATIM from
// https://machiavelli-in.vercel.app/ (names, prices, images, descriptions and
// "View & Buy" links exactly as published there). Nothing is invented — where
// the site states no data, the field stays empty and is listed in `missing`.
//
// This seed is applied only on a FRESH database (first boot / serverless
// storage reset). Scans and manual edits merge over it and always win.
// ─────────────────────────────────────────────────────────────────────────────

export const SEED_WEBSITE_URL = 'https://machiavelli-in.vercel.app/';

export const SEED_WEBSITE: WebsiteConfig = {
  url: SEED_WEBSITE_URL,
  ctaUrl: SEED_WEBSITE_URL,
  name: 'Machiavelli',
  autoDetectName: true,
  scanFrequency: 'daily',
  categoryFilters: [],
  selectionPreferences: {
    preferCategories: [],
    avoidCategories: [],
    minImages: 1,
    preferComplete: true,
  },
  maxPagesPerScan: 40,
  lastScan: null,
  totalProducts: 35,
  robotsRespected: true,
};

const SEED_TIME = '2026-12-11T00:00:00.000Z';

type SeedInput = {
  slug: string;
  name: string;
  brand: string | null;
  category: string;
  price: string;
  image: string;
  buyUrl: string;
  availability: string | null;
  description: string;
  highlights: string[];
};

// ── EXACT star ratings, verbatim from the store feed (/api/products) ──
// The site publishes a real rating per product ("4.5", "4.3", …). These are
// those numbers — nothing invented. At runtime the live store sync refreshes
// them; this map is the floor so a badge NEVER degrades to "4+" while the
// site has a real rating.
export const SEED_RATINGS: Record<string, string> = {
  'ageasy-massage-gun': '4.8',
  'ageasy-bp-monitor': '4.9',
  'mcaffeine-coffee-face-wash': '4.8',
  'mcaffeine-by-the-blues-lotion': '4.7',
  'mcaffeine-vitc-serum': '4.8',
  'coffee-body-scrub': '4.8',
  'mcaffeine-coffee-lip-scrub': '4.8',
  'muscleblaze-biozyme-whey': '4.7',
  'fraganote-drunken-cake': '4.7',
  'snitch-white-striped-shirt': '4.5',
  'lp-black-overshirt': '4.4',
  'rarerabbit-navy-shirt': '4.5',
  'herenow-printed-shirt': '4.4',
  'puma-black-polo': '4.4',
  'ageasy-knee-support': '4.5',
  'hrx-oversized-training-tee': '4.3',
  'bershka-crop-tee': '4.6',
  'dillinger-brown-oversized-tee': '4.4',
  'jahida-floral-kurti': '4.5',
  'kalamir-ethnic-top': '4.6',
  'mcaffeine-sweet-escape-lotion': '4.6',
  'mcaffeine-choco-body-butter': '4.7',
  'mcaffeine-coffee-sunscreen': '4.7',
  'mcaffeine-caramel-body-wash': '4.8',
  'fossil-ch2600': '4.6',
  'fossil-bq2261': '4.5',
  'mk-mk3897': '4.6',
  'carlton-clsscgrn': '4.5',
  'fossil-es3590i': '4.6',
  'titan-regalia-nt1830ym02': '4.5',
  'milton-aura-1000': '4.4',
  'go24-pink-bottle': '4.5',
  'chumbak-terrino-mug': '4.6',
  'earthcraft-sleeping-panda-lamp': '4.5',
  'earthcraft-panda-lamp': '4.5',
};

/** Rating floor for an EXISTING db product (matched by slug id or name). */
export function seedRatingFor(product: { id?: string; name?: string }): string | null {
  const slug = (product.id ?? '').replace(/^mch-/, '');
  const bySlug = SEED_RATINGS[slug];
  if (bySlug) return bySlug;
  const norm = (product.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  for (const raw of RAW) {
    const rn = raw.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (rn === norm && SEED_RATINGS[raw.slug]) return SEED_RATINGS[raw.slug];
  }
  return null;
}

function p(s: SeedInput): Product {
  return {
    id: `mch-${s.slug}`,
    name: s.name,
    url: s.buyUrl,
    description: s.description,
    price: { value: s.price, currency: null },
    category: s.category,
    images: [s.image],
    highlights: s.highlights,
    availability: s.availability,
    brand: s.brand,
    rating: SEED_RATINGS[s.slug] ?? null,
    scrapedAt: SEED_TIME,
    source: 'manual',
    missing: [],
  };
}

const RAW: SeedInput[] = [
  {
    slug: 'ageasy-massage-gun',
    name: 'AGEasy Relief Compact Massage Gun (Black)',
    brand: 'AGEasy Official',
    category: 'Wellness & Recovery',
    price: '₹999',
    image: 'https://machiavelli-in.vercel.app/products/001/ageasy-massage-gun-main.webp',
    buyUrl: 'https://bitli.in/CxwuaBQ',
    availability: 'Free Pan-India Delivery · Online / Secure Checkout',
    description:
      'Compact & lightweight massage gun for everyday muscle stiffness and relaxation. 6 comfort speed levels, 2 smart auto modes (Gentle relaxation & Deep percussion), simple one-button easy control, pressure-sensitive response, 4 interchangeable heads (Round, Flat, Bullet, Fork), whisper-quiet motor (under 45 dB), long-lasting battery backup, Type-C fast charging, and 15-minute auto shut-off. Ideal for neck, shoulders, back, arms, and legs.',
    highlights: ['6 comfort speed levels', '4 interchangeable heads', 'Whisper-quiet motor under 45 dB', 'Type-C fast charging'],
  },
  {
    slug: 'ageasy-bp-monitor',
    name: 'AGEasy One Touch Digital BP Monitor',
    brand: 'AGEasy',
    category: 'Wellness & Recovery',
    price: '₹999',
    image: 'https://d1t5veyfem8rxa.cloudfront.net/product_compress/640/6afe89219e4ed_One_Touch_1795066145.png.webp',
    buyUrl: 'https://bitli.in/X1j71mP',
    availability: 'Free Pan-India Delivery · Online / Secure Checkout',
    description:
      'One-touch automatic upper-arm blood pressure monitor with large multi-colour LED display, dual-user memory (99 readings per user), irregular heartbeat detection, and Type-C charging + 4 AAA battery support. Includes 7-day return & replacement on store. Use code CK10 for extra discount.',
    highlights: ['One-touch automatic measurement', 'Dual-user memory, 99 readings each', 'Irregular heartbeat detection'],
  },
  {
    slug: 'mcaffeine-coffee-face-wash',
    name: 'mCaffeine Coffee Face Wash - 100 ml',
    brand: 'mCaffeine',
    category: 'Beauty & Grooming',
    price: '₹349',
    image: 'https://www.mcaffeine.com/cdn/shop/files/coffee_face_wah_e260c679-a4c9-401d-92ed-90bd64a16de0.jpg?v=1789647783',
    buyUrl: 'https://bitli.in/62G6F7T',
    availability: 'Check Pincode on Store · Check at Checkout',
    description:
      'Deep-cleansing coffee & caffeine face wash (100 ml) that removes oil, dirt, tan, and impurities while keeping skin hydrated for up to 24 hours. Suitable for oily, combination, sensitive, and acne-prone skin. Store offer: Buy 2 & Get 2 Free on eligible orders.',
    highlights: ['Coffee & caffeine deep cleanse', 'Hydration up to 24 hours', 'For oily, combination & sensitive skin'],
  },
  {
    slug: 'mcaffeine-by-the-blues-lotion',
    name: 'mCaffeine By the Blues Brightening Perfume Body Lotion - 300 ml',
    brand: 'mCaffeine',
    category: 'Beauty & Grooming',
    price: '₹599',
    image: 'https://www.mcaffeine.com/cdn/shop/files/1.webp?v=1793267454',
    buyUrl: 'https://bitli.in/iOic4U1',
    availability: 'Check Pincode on Store · Check at Checkout',
    description:
      '300 ml perfume body lotion with Niacinamide and Glutathione for skin brightening, deep moisture, and fresh fragrance. Store offers shown on the page include Buy 1 Get 1 combo and Buy 2 & Get 2 free plus a free full-size item on eligible orders—check exact offer rules and cart eligibility on the store page.',
    highlights: ['Niacinamide & Glutathione', 'Skin brightening + deep moisture', 'Fresh perfume fragrance'],
  },
  {
    slug: 'mcaffeine-vitc-serum',
    name: 'mCaffeine Green Tea & 15% Vitamin C Face Serum - 30 ml',
    brand: 'mCaffeine',
    category: 'Beauty & Grooming',
    price: '₹699',
    image: 'https://www.mcaffeine.com/cdn/shop/files/Gt_vit_C_serum.jpg?v=1734689886',
    buyUrl: 'https://bitli.in/cFhrkoV',
    availability: 'Check Pincode on Store · Check at Checkout',
    description:
      '30 ml lightweight face serum with 15% Vitamin C, Green Tea, and Caffeine to help with skin glow, dark spots, and hydration. Store offers shown on the page include Buy 1 Get 1 combo and Buy 2 & Get 2 free plus a free full-size item on eligible orders—check exact offer rules and cart eligibility on the store page.',
    highlights: ['15% Vitamin C + Green Tea', 'Targets dark spots & glow', 'Lightweight 30 ml serum'],
  },
  {
    slug: 'coffee-body-scrub',
    name: 'Coffee Body Scrub - 100 g',
    brand: 'mCaffeine',
    category: 'Beauty & Grooming',
    price: '₹449',
    image: 'https://www.mcaffeine.com/cdn/shop/files/Card-1_option1_1_96ded4cb-8614-4bea-9afc-d0318a255f36.jpg?v=1789647802',
    buyUrl: 'https://bitli.in/3C5jkIP',
    availability: 'Check Pincode on Store · Check at Checkout',
    description:
      '100 g coffee and coconut body scrub to remove tan, buff away dead skin, and leave skin feeling smooth. Store offers shown on the page include a Buy 1 Get 1 combo option (Rs. 499) and Buy 2 & Get 2 free plus a free full-size item on eligible orders—check exact offer rules and cart eligibility on the store page.',
    highlights: ['Coffee & coconut scrub', 'Removes tan & dead skin', '100 g pack'],
  },
  {
    slug: 'mcaffeine-coffee-lip-scrub',
    name: 'mCaffeine Coffee Lip Scrub - 12g',
    brand: 'mCaffeine',
    category: 'Beauty & Grooming',
    price: '₹299',
    image: 'https://www.mcaffeine.com/cdn/shop/products/IMG1_f004115a-3566-42a1-bbd9-86ba97df9d0a.jpg?v=1680172324',
    buyUrl: 'https://bitli.in/rpO3abt',
    availability: 'Check Pincode on Store · Check at Checkout',
    description:
      '12 g coffee lip scrub with Caffeine, Cane Sugar, and Coconut Oil to gently exfoliate dry lips and help with lip tan and smoothness. Store offers shown on the page include Buy 2 & Get 2 free plus a free full-size item on eligible orders—check exact offer rules and cart eligibility on the store page.',
    highlights: ['Caffeine, Cane Sugar & Coconut Oil', 'Gentle lip exfoliation', 'Helps with lip tan'],
  },
  {
    slug: 'muscleblaze-biozyme-whey',
    name: 'MuscleBlaze Biozyme Whey PR (Molten Chocolate Cake, 1 kg)',
    brand: 'MuscleBlaze',
    category: 'Wellness & Recovery',
    price: '₹3,549',
    image: 'https://img4.hkrtcdn.com/45155/prd_4515413-MuscleBlaze-Biozyme-Whey-PR-2.2-lb-Molten-Chocolate-Cake_o.jpg',
    buyUrl: 'https://bitli.in/h43zaOk',
    availability: 'Check Pincode on Store · Check at Checkout',
    description:
      '1 kg Whey PR concentrate protein in Molten Chocolate Cake flavour with 30g protein and added Creatine and AstraGin as listed on the store. Offers shown include ₹3,372 price with code BIOX and other store offers, plus 71 MB Cash and 2-EMI plan options—check final terms and eligibility on the store page.',
    highlights: ['30g protein per serving', 'Added Creatine & AstraGin', 'Molten Chocolate Cake flavour'],
  },
  {
    slug: 'fraganote-drunken-cake',
    name: 'Fraganote Drunken Cake 50ML',
    brand: 'Fraganote',
    category: 'Beauty & Grooming',
    price: '₹1,199',
    image: 'https://fraganote.com/cdn/shop/files/1_9552af4c-02d2-4ebe-a318-77306e2394d3.webp?v=1774253151&width=1946',
    buyUrl: 'https://bitli.in/F9ai7X1',
    availability: 'Free Shipping · Check at Checkout, COD Available',
    description:
      '50 ml unisex eau de parfum with sweet tiramisu, chocolate, coffee, caramel, and vanilla notes. Store page shows free shipping, COD, and a 2 for ₹1899 + free gift bundle option—check exact offer terms at checkout.',
    highlights: ['Unisex eau de parfum', 'Tiramisu, chocolate & vanilla notes', '50 ml'],
  },
  {
    slug: 'snitch-white-striped-shirt',
    name: 'Snitch White Classic Slim Fit Vertical Striped Cotton Casual Shirt',
    brand: 'Myntra',
    category: "Men's Fashion",
    price: '₹559',
    image: 'https://i.postimg.cc/mD7r22W5/IMG-20261205-074203.jpg',
    buyUrl: 'https://myntr.it/DmgI5UC',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      '100% cotton white vertical striped casual shirt with a slim fit, button-down collar, long sleeves, and curved hem. Store page shows ₹559 (72% off MRP ₹1999), pay on delivery, 14-day return & exchange, and first-order/bank coupon offers—check size availability and final offer rules on Myntra.',
    highlights: ['100% cotton', 'Slim fit, button-down collar', 'White vertical stripes'],
  },
  {
    slug: 'lp-black-overshirt',
    name: 'Louis Philippe Jeans Men Slim Fit Over Dyed Soft Handfeel Full Sleeve Casual Shirt (Black)',
    brand: 'Myntra',
    category: "Men's Fashion",
    price: '₹1,079',
    image: 'https://i.postimg.cc/VL0031d9/IMG-20261205-082316.jpg',
    buyUrl: 'https://myntr.it/c7V3D05',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      '100% cotton over-dyed black casual shirt with a slim fit, spread collar, full sleeves, curved hem, and soft handfeel. Store page shows ₹1,079 (46% off MRP ₹1999), pay on delivery, 14-day return & exchange, and first-order/bank coupon offers—check size availability and final offer rules on Myntra.',
    highlights: ['100% cotton, soft handfeel', 'Over-dyed black', 'Slim fit full sleeves'],
  },
  {
    slug: 'rarerabbit-navy-shirt',
    name: 'RARE RABBIT Men Regular Fit Navy Solid Casual Shirt',
    brand: 'Myntra',
    category: "Men's Fashion",
    price: '₹1,025',
    image: 'https://i.postimg.cc/wBFBtxWy/IMG-20261205-091809.jpg',
    buyUrl: 'https://myntr.it/37pqNe1',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      'Navy blue solid opaque casual shirt with a regular fit, spread collar, long sleeves, button placket, and curved hem. Store page shows ₹1,025 (62% off MRP ₹2699), pay on delivery, 14-day return & exchange, and first-order/bank coupon offers—check size availability and final offer rules on Myntra.',
    highlights: ['Navy solid opaque fabric', 'Regular fit', 'Spread collar long sleeves'],
  },
  {
    slug: 'herenow-printed-shirt',
    name: 'HERE&NOW Men Slim Fit Printed Casual Shirt',
    brand: 'Myntra',
    category: "Men's Fashion",
    price: '₹663',
    image: 'https://i.postimg.cc/MKSGzK8w/Buy-HERE-NOW-Men-Slim-Fit-Printed-Casual-Shirt-Shirts-for-Men-39044054-Myntra.webp',
    buyUrl: 'https://myntr.it/uFmnt5s',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      'Off-white abstract printed casual shirt with a slim fit, spread collar, button placket, long sleeves, and straight hem. Store page shows ₹663 (67% off MRP ₹1999), pay on delivery, 7-day return & exchange, and first-order/bank coupon offers—check size availability and final offer rules on Myntra.',
    highlights: ['Off-white abstract print', 'Slim fit with spread collar', 'Long sleeves straight hem'],
  },
  {
    slug: 'puma-black-polo',
    name: 'Puma Mens Logo Polo - Black',
    brand: 'Myntra',
    category: "Men's Fashion",
    price: '₹764',
    image: 'https://i.postimg.cc/NfJtn1BR/Buy-Puma-Mens-Logo-Polo-Black-Tshirts-for-Men-30850266-Myntra.webp',
    buyUrl: 'https://myntr.it/vrOlNT2',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      '100% cotton black polo t-shirt with a slim fit, ribbed polo collar, front button placket, short sleeves, and chest logo. Store page shows ₹764 for M–XXL and ₹713 for XS–S (55% off MRP ₹1699), pay on delivery, 14-day return & exchange, and coupon/bank offers—check size availability and final offer rules on Myntra.',
    highlights: ['100% cotton polo', 'Ribbed polo collar', 'Chest logo'],
  },
  {
    slug: 'ageasy-knee-support',
    name: 'AGEasy Wrap-Cross Knee Support',
    brand: 'AGEasy',
    category: 'Wellness & Recovery',
    price: '₹999',
    image: 'https://d1t5veyfem8rxa.cloudfront.net/product_compress/640/6afea05fc2246_Flex_knee_cap_1795072095.png.webp',
    buyUrl: 'https://bitli.in/bG1zQoD',
    availability: 'Free Pan-India Delivery · Check at Checkout',
    description:
      'Open-wrap adjustable knee support in black with metal side stabilizers and a silicone patella ring for everyday walking, stairs, and joint stability. Available in S, M, L, and XL sizes (15.6 in to 21.5 in chart shown on store). Store page lists ₹999 (33% off MRP ₹1,499), free PAN-India delivery, and 7-day returns and replacement.',
    highlights: ['Metal side stabilizers', 'Silicone patella ring', 'Adjustable S–XL sizes'],
  },
  {
    slug: 'hrx-oversized-training-tee',
    name: 'HRX by Hrithik Roshan Drop-Shoulder Sleeves Oversized Training T-shirt',
    brand: 'Myntra',
    category: "Women's Fashion",
    price: '₹472',
    image: 'https://i.postimg.cc/Nj8H57hS/Buy-HRX-by-Hrithik-Roshan-Drop-Shoulder-Sleeves-Oversized-Training-T-shirt-Tshirts-for-Women-29865.webp',
    buyUrl: 'https://myntr.it/R3GIr1a',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      '100% knitted cotton black oversized training t-shirt with a round neck, longline length, and three-quarter drop-shoulder sleeves. Store page shows ₹472 (57% off MRP ₹1,099), pay on delivery, 7-day return & exchange, and first-order/bank coupon offers—check size availability and final offer rules on Myntra.',
    highlights: ['100% knitted cotton', 'Oversized training fit', 'Drop-shoulder 3/4 sleeves'],
  },
  {
    slug: 'bershka-crop-tee',
    name: 'Bershka Short sleeve crew neck T-shirt',
    brand: 'Myntra',
    category: "Women's Fashion",
    price: '₹585',
    image: 'https://i.postimg.cc/d1FkvhSJ/Buy-Bershka-Short-sleeve-crew-neck-T-shirt-Tshirts-for-Women-36739392-Myntra.webp',
    buyUrl: 'https://myntr.it/yS8ZGPx',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      'Grey solid crop t-shirt made from 96% cotton and 4% elastane with a crew neck and short sleeves. Store page lists ₹585 (₹65 off MRP ₹650), pay on delivery, 5-day return & exchange, and prepaid/bank coupon offers—check size availability and final offer rules on Myntra.',
    highlights: ['96% cotton, 4% elastane', 'Grey solid crop fit', 'Crew neck short sleeves'],
  },
  {
    slug: 'dillinger-brown-oversized-tee',
    name: 'DILLINGER Women Brown Solid Pure Cotton Oversized T-shirt',
    brand: 'Myntra',
    category: "Women's Fashion",
    price: '₹401',
    image: 'https://i.postimg.cc/y85pfHp3/Buy-DILLINGER-Women-Brown-Solid-Pure-Cotton-Oversized-T-shirt-Tshirts-for-Women-19726938-Myntra.webp',
    buyUrl: 'https://myntr.it/BtZYKTU',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      '100% knitted pure cotton brown oversized t-shirt with a round neck, longline length, and short drop-shoulder sleeves. Store page shows ₹401 (33% off MRP ₹599), pay on delivery, 14-day return & exchange, and first-order/bank coupon offers—check size availability and final offer rules on Myntra.',
    highlights: ['Pure cotton knit', 'Brown oversized fit', 'Drop-shoulder sleeves'],
  },
  {
    slug: 'jahida-floral-kurti',
    name: 'JAHIDA COMFORT WITH STYLE Floral Printed Square Neck Pure Cotton Kurti',
    brand: 'Myntra',
    category: "Women's Fashion",
    price: '₹393',
    image: 'https://i.postimg.cc/4dVBW2mV/Buy-JAHIDA-COMFORT-WITH-STYLE-Floral-Printed-Square-Neck-Pure-Cotton-Kurti-Kurtis-for-Women-406632.webp',
    buyUrl: 'https://myntr.it/Wm5vYhq',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      '100% pure cotton pink and multicoloured floral printed A-line short kurti with a square neck, long flared bell sleeves, corset-style lace-up back, and straight hem. Store page shows ₹393 (74% off MRP ₹1,499), pay on delivery, 7-day return & exchange, and first-order/bank coupon offers—check size availability and final offer rules on Myntra.',
    highlights: ['100% pure cotton', 'Floral printed A-line', 'Square neck bell sleeves'],
  },
  {
    slug: 'kalamir-ethnic-top',
    name: 'KALAMIR Print Ethnic Cotton Top',
    brand: 'Myntra',
    category: "Women's Fashion",
    price: '₹572',
    image: 'https://i.postimg.cc/5y15txpk/Buy-KALAMIR-Print-Ethnic-Cotton-Top-Tops-for-Women-37531587-Myntra.webp',
    buyUrl: 'https://myntr.it/K3dg361',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      '100% woven cotton red ethnic-printed regular top with a square neck, long sleeves, and side lace-up tie details. Store page shows ₹572 (74% off MRP ₹2,283), pay on delivery, 7-day return & exchange, and first-order/bank coupon offers—check size availability and final offer rules on Myntra.',
    highlights: ['100% woven cotton', 'Red ethnic print', 'Side lace-up tie details'],
  },
  {
    slug: 'mcaffeine-sweet-escape-lotion',
    name: 'mCaffeine Sweet Escape Perfume Body Lotion - 300ml',
    brand: 'mCaffeine',
    category: 'Beauty & Grooming',
    price: '₹499',
    image: 'https://www.mcaffeine.com/cdn/shop/files/1_2_394b466e-655c-4d48-8e93-13ed283eb845.webp?v=1793267821',
    buyUrl: 'https://bitli.in/47FafUd',
    availability: 'Check Pincode on Store · Check at Checkout',
    description:
      '300ml lightweight 2-in-1 perfume body lotion made with niacinamide, cocoa butter, and shea butter in a fruity-floral scent. Store page lists MRP ₹499, free delivery on pincode check, and bundle offers—check final cart discounts on mCaffeine.',
    highlights: ['Niacinamide, cocoa & shea butter', 'Fruity-floral scent', 'Lightweight 2-in-1 lotion'],
  },
  {
    slug: 'mcaffeine-choco-body-butter',
    name: 'mCaffeine Choco Body Butter - 250g',
    brand: 'mCaffeine',
    category: 'Beauty & Grooming',
    price: '₹645',
    image: 'https://www.mcaffeine.com/cdn/shop/files/Choco_Body_Butter_-_250g_ba042510-f01e-4aff-836c-a14ac2358368.jpg?v=1770974896',
    buyUrl: 'https://bitli.in/9LKj7or',
    availability: 'Check Pincode on Store · Check at Checkout',
    description:
      '250g rich body butter formulated with cocoa butter, shea butter, and caramel in a chocolate aroma for dry skin. Store page lists MRP ₹645, pincode-based delivery check, and bundle offers—check final cart discounts on mCaffeine.',
    highlights: ['Cocoa butter & shea butter', 'Chocolate caramel aroma', 'Rich care for dry skin'],
  },
  {
    slug: 'mcaffeine-coffee-sunscreen',
    name: 'mCaffeine Detan & Oil Control Coffee Sunscreen SPF 50 PA++++ - 50ml',
    brand: 'mCaffeine',
    category: 'Beauty & Grooming',
    price: '₹399',
    image: 'https://www.mcaffeine.com/cdn/shop/files/de_tan_sunscreen.jpg?v=1734689206l',
    buyUrl: 'https://bitli.in/qKgxx93',
    availability: 'Check Pincode on Store · Check at Checkout',
    description:
      '50ml lightweight SPF 50 PA++++ sunscreen formulated with coffee, caffeine, hyaluronic acid, and niacinamide (vitamin B3) in a water-resistant, zero-white-cast formula for oily and combination skin. Store page lists MRP ₹399, pincode-based delivery check, and bundle offers—check final cart discounts on mCaffeine.',
    highlights: ['SPF 50 PA++++', 'Zero white cast, water-resistant', 'Coffee + hyaluronic acid'],
  },
  {
    slug: 'mcaffeine-caramel-body-wash',
    name: 'mCaffeine Exfoliating Caramel Crunch Body Wash - 300ml',
    brand: 'mCaffeine',
    category: 'Beauty & Grooming',
    price: '₹449',
    image: 'https://www.mcaffeine.com/cdn/shop/files/Card_1_1_1_00cad089-3be5-411f-b142-e7992f4e27d8.webp?v=1789649109',
    buyUrl: 'https://bitli.in/fua0tSo',
    availability: 'Check Pincode on Store · Check at Checkout',
    description:
      '300ml exfoliating body wash formulated with 1% salicylic acid, 2% lactic acid, 3% willow bark, walnut particles, and 5% glycerin in a caramel-butterscotch scent for bumpy skin and body acne. Store page lists MRP ₹449, pincode-based delivery check, and bundle offers—check final cart discounts on mCaffeine.',
    highlights: ['1% salicylic + 2% lactic acid', 'Walnut scrub particles', 'For bumpy skin & body acne'],
  },
  {
    slug: 'fossil-ch2600',
    name: 'Fossil Men Black Dial Chronograph Watch CH2600',
    brand: 'Myntra',
    category: 'Accessories',
    price: '₹6,122',
    image: 'https://i.postimg.cc/mrykbFZJ/Buy-Fossil-Men-Black-Dial-Chronograph-Watch-CH2600-Watches-for-Men-21670-Myntra.webp',
    buyUrl: 'https://myntr.it/xM2weS8',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      'Analogue chronograph watch with a stainless steel case, black dial with luminous markings, three subdials for date, day, and hour display, silver-toned steel strap with butterfly clasp, 100m water resistance, and 2-year warranty. Store page lists ₹6,122 (51% off MRP ₹12,495), pay on delivery, 7-day return & exchange, and first-order/bank coupon offers—check final offer rules on Myntra.',
    highlights: ['Stainless steel chronograph', 'Three subdials + luminous dial', '100m water resistance'],
  },
  {
    slug: 'fossil-bq2261',
    name: 'Fossil Men Black Chronograph Analogue Watch BQ2261',
    brand: 'Myntra',
    category: 'Accessories',
    price: '₹5,977',
    image: 'https://i.postimg.cc/Y9FDBwwg/Buy-Fossil-Men-Black-Chronograph-Analogue-Watch-BQ2261-Watches-for-Men-13660402-Myntra.webp',
    buyUrl: 'https://myntr.it/SkI3eIM',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      'Quartz analogue chronograph watch with a 48mm round stainless steel case, black dial with Roman numerals and glow-in-the-dark inlays, brown leather strap with tang buckle closure, 50m water resistance, and 2-year brand warranty. Store page lists ₹5,977 (54% off MRP ₹12,995), pay on delivery, 7-day return & exchange, and first-order/bank coupon offers—check final offer rules on Myntra.',
    highlights: ['48mm quartz chronograph', 'Brown leather strap', '50m water resistance'],
  },
  {
    slug: 'mk-mk3897',
    name: 'Michael Kors Women Rose Gold Pyper Analogue Watch MK3897',
    brand: 'Myntra',
    category: 'Accessories',
    price: '₹7,587',
    image: 'https://i.postimg.cc/ZntbJZv5/Buy-Michael-Kors-Women-Rose-Gold-Pyper-Analogue-Watch-MK3897-Watches-for-Women-10899600-Myntra.webp',
    buyUrl: 'https://myntr.it/6n14xsy',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      'Quartz analogue watch with a 38mm round stainless steel case, solid rose gold dial, 16mm rose gold-toned stainless steel bracelet strap with foldover closure, 50m water resistance, and 1-year brand warranty. Store page lists ₹7,587 (54% off MRP ₹16,495), pay on delivery, 7-day return & exchange, and first-order/bank coupon offers—check final offer rules on Myntra.',
    highlights: ['Rose gold 38mm case', 'Stainless steel bracelet', '50m water resistance'],
  },
  {
    slug: 'carlton-clsscgrn',
    name: 'Carlton London Women Dial & Stainless Steel Bracelet Style Straps Analogue Watch CLSSCDGRN',
    brand: 'Myntra',
    category: 'Accessories',
    price: '₹2,430',
    image: 'https://i.postimg.cc/Qtf181B6/Buy-Carlton-London-Women-Dial-Stainless-Steel-Bracelet-Style-Straps-Analogue-Watch-CLSSCDGRN-Wat.jpg',
    buyUrl: 'https://myntr.it/lGWru4z',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      'Quartz analogue watch with a 29mm textured square green stainless steel dial, rose gold-toned stainless steel bracelet strap with foldover closure, water resistance, signature box, and 1-year brand warranty. Store page lists ₹2,430 (55% off MRP ₹5,400), pay on delivery, 14-day return & exchange, and first-order/bank coupon offers—check final offer rules on Myntra.',
    highlights: ['29mm square green dial', 'Rose gold-toned bracelet', 'Signature box included'],
  },
  {
    slug: 'fossil-es3590i',
    name: 'Fossil Women Rose Gold-Toned Analogue Watch ES3590I',
    brand: 'Myntra',
    category: 'Accessories',
    price: '₹7,102',
    image: 'https://i.postimg.cc/CL2jWGDK/Buy-Fossil-Women-Rose-Gold-Toned-Analogue-Watch-ES3590I-Watches-for-Women-7983183-Myntra.jpg',
    buyUrl: 'https://myntr.it/0qYI7dm',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      'Quartz analogue watch with a 35mm round stainless steel case, embellished bezel, solid rose gold-toned dial with calendar subdials and glow-in-the-dark inlays, 20mm rose gold-toned stainless steel bracelet strap with foldover closure, 50m water resistance, and 2-year brand warranty. Store page lists ₹7,102 (51% off MRP ₹14,495), pincode-based delivery and pay on delivery check, and bank coupon offers—check final offer rules on Myntra.',
    highlights: ['Embellished bezel 35mm', 'Calendar subdials', '50m water resistance'],
  },
  {
    slug: 'titan-regalia-nt1830ym02',
    name: 'Titan Regalia Premium Chronograph Analog Forest Green Dial Watch For Men Nt1830ym02',
    brand: 'Myntra',
    category: 'Accessories',
    price: '₹16,496',
    image: 'https://i.postimg.cc/1RVPG6Pq/Buy-Titan-Regalia-Premium-Chronograph-Analog-With-Forest-Green-Dial-Watch-For-Men-Nt1830ym02-Watch.jpg',
    buyUrl: 'https://myntr.it/jm4PgJS',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      'Quartz analogue chronograph watch with a 45.6mm round gold-toned stainless steel case, forest green dial with multifunction subdials and date window, gold-toned stainless steel strap with push-button diver clasp, 50m water resistance, and 2-year brand warranty. Store page lists ₹16,496 (25% off MRP ₹21,995), pincode-based delivery and pay on delivery check, and bank coupon offers—check final offer rules on Myntra.',
    highlights: ['45.6mm gold-toned case', 'Forest green multifunction dial', 'Push-button diver clasp'],
  },
  {
    slug: 'milton-aura-1000',
    name: 'Milton Aura 1000 Grey Stainless Steel Double Wall Vacuum Water Bottle - 1000ml',
    brand: 'Myntra',
    category: 'Home & Living',
    price: '₹1,042',
    image: 'https://i.postimg.cc/MKTkh6YW/Buy-Milton-Aura-1000-Grey-Stainless-Steel-Double-Wall-Vacuum-Water-Bottle-1000ml-Water-Bottle-fo.webp',
    buyUrl: 'https://myntr.in/p2uOEv',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      '1000ml (1.05L) SS 304 stainless steel double-wall vacuum insulated water bottle with inner copper coating, leak-proof screw cap with carry strap, and up to 24-hour hot and cold retention. Store page lists ₹1,042 (₹123 off MRP ₹1,165), pay on delivery, 7-day return & exchange, and multi-item/bank coupon offers—check final offer rules on Myntra.',
    highlights: ['SS 304 double-wall vacuum', '24-hour hot & cold retention', 'Leak-proof with carry strap'],
  },
  {
    slug: 'go24-pink-bottle',
    name: 'Go24 Craft Stainless Steel Single Wall Fridge Water Bottle & Sipper Cap Pink 950ml',
    brand: 'Myntra',
    category: 'Home & Living',
    price: '₹299',
    image: 'https://i.postimg.cc/QCr8QH9K/Buy-Go24-Craft-Stainless-Steel-Single-Wall-Fridge-Water-Bottle-Sipper-Cap-Pink-950ml-Water-Bottl.jpg',
    buyUrl: 'https://myntr.in/JuJayi',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      '950ml BPA-free single-wall stainless steel fridge water bottle with a leak-proof sipper cap, wide mouth, and powder-coated finish for fast fridge cooling and daily gym, office, or school use. Store page lists ₹299 (₹350 off MRP ₹649), pay on delivery, 7-day return & exchange, and multi-item/bank coupon offers—check final offer rules on Myntra.',
    highlights: ['BPA-free stainless steel', 'Leak-proof sipper cap', 'Powder-coated finish'],
  },
  {
    slug: 'chumbak-terrino-mug',
    name: 'Chumbak Coated Terrina Off White Typography Ceramic Handmade Mug - 300ml',
    brand: 'Myntra',
    category: 'Home & Living',
    price: '₹626',
    image: 'https://i.postimg.cc/TYcnY29y/Buy-Chumbak-Casted-Tarinika-Off-White-Typography-Ceramic-Handmade-Mug-300ml-Cups-And-Mugs-for-Unis.jpg',
    buyUrl: 'https://myntr.in/nv4QP6',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      '300ml handmade glossy ceramic coffee mug in off-white and green typography print, measuring 13 cm x 9 cm x 10 cm with a gift box. Store page lists ₹626 (10% off MRP ₹695), pincode-based delivery and pay on delivery check, and bank coupon offers—check final offer rules on Myntra.',
    highlights: ['Handmade glossy ceramic', 'Off-white typography print', 'Gift box included'],
  },
  {
    slug: 'earthcraft-sleeping-panda-lamp',
    name: 'EarthCraft Silicone Sleeping Panda Rechargeable Table Lamp with Type-C Charging Cable',
    brand: 'Myntra',
    category: 'Home & Living',
    price: '₹363',
    image: 'https://i.postimg.cc/sDLX9v3S/Buy-Earth-Craft-Silicone-Sleeping-Panda-Rechargeable-Table-Lamp-With-Type-C-Charging-Cable-Table-La.jpg',
    buyUrl: 'https://myntr.in/UKLmB9',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      'BPA-free food-grade silicone rechargeable panda night lamp with a 1200mAh battery, USB Type-C charging cable, 8 color modes, and a 30-minute timer, measuring 12 cm x 5 cm x 12 cm. Store page lists ₹363 (74% off MRP ₹1,399), pay on delivery, 7-day return & exchange, and multi-item/bank coupon offers—check final offer rules on Myntra.',
    highlights: ['Food-grade silicone', '1200mAh, 8 color modes', '30-minute timer'],
  },
  {
    slug: 'earthcraft-panda-lamp',
    name: 'EarthCraft Silicone Panda Rechargeable Table Lamp with Type-C Charging Cable',
    brand: 'Myntra',
    category: 'Home & Living',
    price: '₹321',
    image: 'https://i.postimg.cc/G24kL9JQ/Buy-Earth-Craft-Silicone-Panda-Rechargeable-Table-Lamp-With-Type-C-Charging-Cable-Table-Lamps-for-U.jpg',
    buyUrl: 'https://myntr.in/hMrX1g',
    availability: 'Check Pincode on Store · Pay on Delivery Available',
    description:
      'Soft silicone rechargeable upright panda night lamp with scarf detail, USB Type-C charging cable, 7 color modes, and touch tap control, measuring 5 cm x 5 cm x 5 cm. Store page lists ₹321 (77% off MRP ₹1,399), pay on delivery, 7-day return & exchange, and multi-item/bank coupon offers—check final offer rules on Myntra.',
    highlights: ['Soft silicone panda design', '7 color modes, touch control', 'USB Type-C rechargeable'],
  },
];

export const SEED_PRODUCTS: Product[] = RAW.map(p);

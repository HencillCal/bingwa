import mysql from "mysql2/promise";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const db = await mysql.createConnection(databaseUrl);
const sampleOpenId = "sample-seller:samirdatasolutions";
const sampleSlug = "samirdatasolutions";
const packages = [
  { category: "Data", name: "Daily 1 GB", value: "1 GB", validity: "24 hours", description: "Development sample package for live checkout testing.", priceKes: 99 },
  { category: "SMS", name: "Daily SMS 100", value: "100 SMS", validity: "24 hours", description: "Development sample package for live checkout testing.", priceKes: 20 },
  { category: "Minutes", name: "Weekly 200 Minutes", value: "200 mins", validity: "7 days", description: "Development sample package for live checkout testing.", priceKes: 179 },
];

try {
  await db.beginTransaction();
  await db.execute(
    `INSERT INTO users (openId, name, email, loginMethod, role)
     VALUES (?, ?, ?, ?, 'seller')
     ON DUPLICATE KEY UPDATE name = VALUES(name), role = 'seller', updatedAt = CURRENT_TIMESTAMP`,
    [sampleOpenId, "Samir Data Solutions (Sample)", "sample-seller@multibingwa.local", "development-seed"],
  );
  const [[user]] = await db.query("SELECT id FROM users WHERE openId = ? LIMIT 1", [sampleOpenId]);
  await db.execute(
    `INSERT INTO storefronts (ownerUserId, slug, name, supportPhone, status)
     VALUES (?, ?, ?, ?, 'open')
     ON DUPLICATE KEY UPDATE ownerUserId = VALUES(ownerUserId), name = VALUES(name), supportPhone = VALUES(supportPhone), status = 'open'`,
    [user.id, sampleSlug, "Samir Data Solutions", "+254700123456"],
  );
  const [[storefront]] = await db.query("SELECT id FROM storefronts WHERE slug = ? LIMIT 1", [sampleSlug]);
  await db.execute(
    `INSERT INTO sellerMemberships (userId, storefrontId, membershipRole, status)
     VALUES (?, ?, 'owner', 'active')
     ON DUPLICATE KEY UPDATE status = 'active', membershipRole = 'owner'`,
    [user.id, storefront.id],
  );

  for (const item of packages) {
    await db.execute(
      `INSERT INTO catalogueProducts (ownerStorefrontId, category, name, value, validity, description, active)
       VALUES (?, ?, ?, ?, ?, ?, true)
       ON DUPLICATE KEY UPDATE value = VALUES(value), validity = VALUES(validity), description = VALUES(description), active = true`,
      [storefront.id, item.category, item.name, item.value, item.validity, item.description],
    );
    const [[product]] = await db.query("SELECT id FROM catalogueProducts WHERE ownerStorefrontId = ? AND name = ? LIMIT 1", [storefront.id, item.name]);
    await db.execute(
      `INSERT INTO sellerOffers (storefrontId, productId, priceKes, available)
       VALUES (?, ?, ?, true)
       ON DUPLICATE KEY UPDATE priceKes = VALUES(priceKes), available = true`,
      [storefront.id, product.id, item.priceKes],
    );
  }

  await db.commit();
  const [rows] = await db.query(
    `SELECT s.slug, s.name, s.status, p.category, p.name AS productName, o.priceKes, o.available
     FROM storefronts s
     JOIN catalogueProducts p ON p.ownerStorefrontId = s.id
     JOIN sellerOffers o ON o.storefrontId = s.id AND o.productId = p.id
     WHERE s.slug = ? ORDER BY p.category, p.name`,
    [sampleSlug],
  );
  console.log(JSON.stringify({ seeded: true, sample: true, storefront: sampleSlug, packages: rows }, null, 2));
} catch (error) {
  await db.rollback();
  throw error;
} finally {
  await db.end();
}

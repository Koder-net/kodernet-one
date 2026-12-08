import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCatalogItemInput } from "../lib/catalog/items.ts";
import { createCatalogItem, deleteCatalogItem, updateCatalogItem } from "../lib/db/catalog-items.ts";
import { deleteCatalogPackage, updateCatalogPackage } from "../lib/db/catalog-packages.ts";
import { parseNewPackage } from "../lib/catalog/packages.ts";

describe("parseCatalogItemInput", () => {
  it("parses software and hardware items with exact cents", () => {
    const sw = parseCatalogItemInput({
      name: "Kodernet Cloud Backup",
      kind: "software",
      price: "15,000",
      description: "Automated daily cloud backup",
    });
    assert.equal(sw.ok, true);
    if (sw.ok) {
      assert.equal(sw.value.code, "kodernet-cloud-backup");
      assert.equal(sw.value.condition, null);
      assert.equal(sw.value.priceCents, BigInt(1500000));
    }

    const hw = parseCatalogItemInput({
      name: "Thermal Paper Roll Box",
      kind: "hardware",
      itemCondition: "new",
      price: "4,500.50",
    });
    assert.equal(hw.ok, true);
    if (hw.ok) {
      assert.equal(hw.value.code, "thermal-paper-roll-box-new");
      assert.equal(hw.value.condition, "new");
      assert.equal(hw.value.priceCents, BigInt(450050));
    }
  });

  it("validates optional software features and ignores features on hardware", () => {
    const withFeatures = parseCatalogItemInput({
      name: "Custom POS",
      kind: "software",
      price: "25,000",
      features: [{ feature: "POS", includes: "Billing & receipts" }],
    });
    assert.equal(withFeatures.ok, true);
    if (withFeatures.ok) {
      assert.deepEqual(withFeatures.value.features, [{ feature: "POS", includes: "Billing & receipts" }]);
    }

    const badFeature = parseCatalogItemInput({
      name: "Custom POS",
      kind: "software",
      price: "25,000",
      features: [{ feature: "", includes: "No name" }],
    });
    assert.equal(badFeature.ok, false);
  });

  it("refuses hardware without valid condition or zero price", () => {
    assert.equal(
      parseCatalogItemInput({ name: "Scanner", kind: "hardware", price: "1000" }).ok,
      false,
    );
    assert.equal(
      parseCatalogItemInput({ name: "Software", kind: "software", price: "0" }).ok,
      false,
    );
  });
});

describe("catalog item & package DB CRUD", () => {
  it("creates, updates with price history, and refuses deleting referenced items", async () => {
    const queries: string[] = [];
    const client = {
      async query(text: string) {
        queries.push(text.trim());
        if (text.includes("SELECT id FROM catalog_items WHERE code")) return { rows: [] };
        if (text.includes("SELECT id, price FROM catalog_items WHERE id")) {
          return { rows: [{ id: "item-1", price: "10000.00" }] };
        }
        if (text.includes("SELECT id FROM catalog_items WHERE id = $1 FOR UPDATE")) {
          return { rows: [{ id: "item-1" }] };
        }
        if (text.includes("EXISTS (SELECT 1 FROM quotation_lines")) {
          return {
            rows: [
              {
                in_quotes: true,
                in_pos: false,
                in_receipts: false,
                in_stock: false,
                in_suppliers: false,
                in_packages: false,
              },
            ],
          };
        }
        return { rows: [] };
      },
    };

    const parsed = parseCatalogItemInput({
      name: "Test Item",
      kind: "software",
      price: "12,000",
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    const created = await createCatalogItem(client, parsed.value);
    assert.equal(created.ok, true);
    assert.ok(queries.some((q) => q.startsWith("INSERT INTO catalog_items")));

    const updated = await updateCatalogItem(client, "item-1", parsed.value);
    assert.equal(updated.ok, true);
    if (updated.ok) assert.equal(updated.priceChanged, true);
    assert.ok(queries.some((q) => q.startsWith("UPDATE catalog_items")));

    const delBlocked = await deleteCatalogItem(client, "item-1");
    assert.equal(delBlocked.ok, false);
    if (!delBlocked.ok) assert.equal(delBlocked.status, 409);
  });

  it("updates and deletes packages", async () => {
    const queries: string[] = [];
    const client = {
      async query(text: string) {
        queries.push(text.trim());
        if (text.includes("SELECT id FROM catalog_packages WHERE id = $1 FOR UPDATE")) {
          return { rows: [{ id: "pkg-1" }] };
        }
        if (text.includes("SELECT id FROM catalog_packages WHERE (code")) return { rows: [] };
        if (text.includes("FROM catalog_items WHERE id = ANY")) return { rows: [{ id: "i1" }] };
        return { rows: [] };
      },
    };

    const parsed = parseNewPackage({
      name: "Updated Bundle",
      price: "50,000",
      items: [{ itemId: "i1", quantity: 1 }],
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    const up = await updateCatalogPackage(client, "pkg-1", parsed.value);
    assert.equal(up.ok, true);
    assert.ok(queries.some((q) => q.startsWith("UPDATE catalog_packages")));

    const del = await deleteCatalogPackage(client, "pkg-1");
    assert.equal(del.ok, true);
    assert.ok(queries.some((q) => q.startsWith("DELETE FROM catalog_packages")));
  });
});

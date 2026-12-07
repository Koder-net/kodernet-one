import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computePackageRetailCents,
  formatPackageSummary,
  parseNewPackage,
} from "../lib/catalog/packages.ts";
import { createCatalogPackage, listCatalogWithPackages } from "../lib/db/catalog-packages.ts";

describe("parseNewPackage", () => {
  it("parses valid package input with integer cents", () => {
    const res = parseNewPackage({
      name: "Starter POS Bundle",
      description: "Software + thermal printer + cash drawer",
      price: "98,500.00",
      items: [
        { itemId: "item-1", quantity: 1 },
        { itemId: "item-2", quantity: 2 },
      ],
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.value.code, "pkg-starter-pos-bundle");
    assert.equal(res.value.priceCents, BigInt(9850000));
    assert.equal(res.value.items.length, 2);
  });

  it("rejects empty items, duplicate items, or zero price", () => {
    assert.equal(parseNewPackage({ name: "Empty", price: "1000", items: [] }).ok, false);
    assert.equal(
      parseNewPackage({
        name: "Dupes",
        price: "1000",
        items: [
          { itemId: "a", quantity: 1 },
          { itemId: "a", quantity: 2 },
        ],
      }).ok,
      false,
    );
    assert.equal(
      parseNewPackage({
        name: "Zero",
        price: "0",
        items: [{ itemId: "a", quantity: 1 }],
      }).ok,
      false,
    );
  });

  it("computes exact retail sum and readable summary", () => {
    const sum = computePackageRetailCents([
      { unitPriceCents: BigInt(8000000), quantity: 1 },
      { unitPriceCents: BigInt(1250000), quantity: 2 },
    ]);
    assert.equal(sum, BigInt(10500000));
    assert.equal(
      formatPackageSummary([
        { name: "Pro Offline", quantity: 1 },
        { name: "Cash Drawer", quantity: 2 },
      ]),
      "1 × Pro Offline + 2 × Cash Drawer",
    );
  });
});

describe("catalog package DB helpers", () => {
  it("creates packages with valid catalog items and returns them with kind = package", async () => {
    const calls: string[] = [];
    const client = {
      async query(text: string, values?: unknown[]) {
        calls.push(text.trim());
        if (text.includes("FROM catalog_packages WHERE code")) {
          return { rows: [] };
        }
        if (text.includes("FROM catalog_items WHERE id = ANY")) {
          return { rows: [{ id: "item-1" }, { id: "item-2" }] };
        }
        if (text.includes("FROM catalog_items\n")) {
          return {
            rows: [
              {
                id: "item-1",
                code: "pro-offline",
                kind: "software",
                name: "Kodernet POS Pro Offline",
                item_condition: null,
                description: "Full local shop management",
                price: "80000.00",
                updated_at: "2026-12-07T00:00:00.000Z",
              },
            ],
          };
        }
        if (text.includes("FROM catalog_packages\n")) {
          return {
            rows: [
              {
                id: "pkg-1",
                code: "pkg-starter",
                name: "Starter Bundle",
                description: "",
                price: "90000.00",
                updated_at: "2026-12-07T00:00:00.000Z",
              },
            ],
          };
        }
        if (text.includes("FROM catalog_package_items pi")) {
          return {
            rows: [
              {
                package_id: "pkg-1",
                item_id: "item-1",
                quantity: 1,
                name: "Kodernet POS Pro Offline",
                kind: "software",
                item_condition: null,
                unit_price: "80000.00",
              },
            ],
          };
        }
        if (values && text.includes("INSERT INTO catalog_packages")) {
          assert.equal(values[4], "90000.00");
        }
        return { rows: [] };
      },
    };

    const parsed = parseNewPackage({
      name: "Starter Bundle",
      price: "90,000",
      items: [
        { itemId: "item-1", quantity: 1 },
        { itemId: "item-2", quantity: 1 },
      ],
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    const created = await createCatalogPackage(client, parsed.value, "owner-1");
    assert.equal(created.ok, true);
    assert.ok(calls.some((sql) => sql.startsWith("INSERT INTO catalog_packages")));
    assert.ok(calls.some((sql) => sql.startsWith("INSERT INTO catalog_package_items")));

    const unified = await listCatalogWithPackages(client);
    assert.equal(unified.length, 2);
    const pkg = unified.find((u) => u.kind === "package");
    assert.ok(pkg);
    assert.equal(pkg.name, "Starter Bundle");
    assert.equal(pkg.description, "1 × Kodernet POS Pro Offline");
    assert.equal(pkg.packageItems?.length, 1);
  });
});

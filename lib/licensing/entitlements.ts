// Pure edition entitlement map aligned with the five Google Sheet feature tabs (L5; Section 2.1, D17, D24).
import type { LicenseEdition } from "../keygen.ts";

export const BASIC_FEATURES = [
  "dashboard",
  "billing",
  "sales_history",
  "returns",
  "products",
  "categories",
] as const;

export const PRO_OFFLINE_ONLY_FEATURES = [
  "cashier_sessions",
  "draft_sales",
  "quotations",
  "customer_accounts",
  "wholesale_loyalty",
  "suppliers",
  "purchase_orders",
  "inventory",
  "serial_imei",
  "barcode_labels",
  "repairs",
  "warranties",
  "pc_builds",
  "branches_transfers",
  "local_delivery",
  "expenses",
  "finance",
  "hr",
  "admin",
  "print_setup",
  "reports_sales",
  "reports_stock",
  "reports_profit_finance",
  "reports_parties",
  "reports_register",
] as const;

export const PRO_ONLINE_ONLY_FEATURES = [
  "offline_first_sync",
  "cloud_sync",
  "live_updates",
  "connection_tools",
  "cloud_media",
  "whatsapp_integrated",
] as const;

export const PRO_MAX_ONLY_FEATURES = [
  "whatsapp_documents",
  "repair_updates",
  "delivery_messages",
  "merchant_alerts",
  "ecom_website",
  "ecom_catalogue",
  "ecom_promotions",
  "ecom_checkout",
  "ecom_courier_pricing",
  "ecom_web_orders",
  "ecom_stock_sync",
  "ecom_service_setup",
] as const;

/** Documented Mobile POS features from the sheet's "Mobile" tab (unlicensed per D17). */
export const MOBILE_INCLUDED_FEATURES = [
  "mobile.pos",
  "mobile.checkout",
  "mobile.inventory",
  "mobile.orders",
  "mobile.returns",
  "mobile.customers",
  "mobile.suppliers",
  "mobile.discounts",
  "mobile.stock_transitions",
  "mobile.reports",
  "mobile.settings",
] as const;

export const EDITION_FEATURES: Readonly<Record<LicenseEdition, readonly string[]>> = {
  basic: [...BASIC_FEATURES],
  pro_offline: [...BASIC_FEATURES, ...PRO_OFFLINE_ONLY_FEATURES],
  pro_online: [...BASIC_FEATURES, ...PRO_OFFLINE_ONLY_FEATURES, ...PRO_ONLINE_ONLY_FEATURES],
  pro_max: [
    ...BASIC_FEATURES,
    ...PRO_OFFLINE_ONLY_FEATURES,
    ...PRO_ONLINE_ONLY_FEATURES,
    ...PRO_MAX_ONLY_FEATURES,
  ],
};

export function normalizeEdition(value: unknown): LicenseEdition {
  if (value === "basic" || value === "pro_offline" || value === "pro_online" || value === "pro_max") {
    return value;
  }
  return "pro_offline";
}

export function normalizePlan(value: unknown): "lifetime" | "1year" | "6month" {
  if (value === "1year" || value === "6month" || value === "lifetime") return value;
  return "lifetime";
}

export function featuresForEdition(edition: unknown): string[] {
  return [...EDITION_FEATURES[normalizeEdition(edition)]];
}

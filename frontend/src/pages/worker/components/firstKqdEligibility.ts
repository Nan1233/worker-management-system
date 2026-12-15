import type { ProductStandardOption } from "../../../services/masterDataService";
import { getFullProductCode } from "../productSuggestionRules";

export function isFirstKqdEnabled(code: string, products: ProductStandardOption[]): boolean {
    const canonical = getFullProductCode(code, products, "GC").trim().toUpperCase();
    return !!canonical && products.some(item => item.product_code.trim().toUpperCase() === canonical && Number(item.gc_kqd_first_enabled) === 1);
}


import { product } from "../infrastructure/da2/product.ts";
import { identity } from "../infrastructure/da2/identity.ts";

export const productStore = () => product;
export const accountStore = () => identity;

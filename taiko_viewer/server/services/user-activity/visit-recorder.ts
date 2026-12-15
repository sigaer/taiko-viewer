import { createHmac } from "node:crypto";

export const visitKey = (salt: string, kind: "device" | "ip", value: string) =>
  createHmac("sha256", salt).update(`${kind}:${value}`).digest("hex");

// Writes docs/openapi.json and a Postman collection from lib/openapi.ts. Run: npm run docs:api
import fs from "node:fs";
import { openapi, operations } from "../lib/openapi.ts";

fs.mkdirSync("docs", { recursive: true });
fs.writeFileSync("docs/openapi.json", JSON.stringify(openapi(), null, 2) + "\n");
const users: Record<string, string> = { dispatcher: "u-dispatch", driver: "u-driver", warehouse: "u-warehouse", customer: "u-customer", admin: "u-admin" };
const tags = [...new Set(operations.map((o) => o.tag))];
const collection = {
  info: { name: "RouteSphere API", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
  variable: [{ key: "baseUrl", value: "http://localhost:3000" }, { key: "user", value: "u-dispatch" }],
  item: tags.map((t) => ({
    name: t,
    item: operations.filter((o) => o.tag === t).map((o) => {
      const role = o.roles?.split(/[ ,(]/)[0];
      const path = o.path.replace(/\{(\w+)\}/g, (_, p) => (p === "code" ? "{{trackingCode}}" : "1"));
      return {
        name: `${o.method.toUpperCase()} ${o.path}`,
        request: {
          method: o.method.toUpperCase(),
          header: [
            { key: "x-demo-user", value: role && users[role] ? users[role] : "{{user}}" },
            { key: "content-type", value: "application/json" },
            ...(o.headers ?? []).map((h) => ({ key: h, value: "{{$guid}}" })),
          ],
          url: { raw: `{{baseUrl}}${path}`, host: ["{{baseUrl}}"], path: path.split("/").filter(Boolean) },
          ...(o.body !== undefined ? { body: { mode: "raw", raw: JSON.stringify(o.body, null, 2) } } : {}),
          description: o.summary + (o.roles ? ` (roles: ${o.roles})` : ""),
        },
      };
    }),
  })),
};
fs.writeFileSync("docs/routesphere.postman_collection.json", JSON.stringify(collection, null, 2) + "\n");
console.log(`wrote ${operations.length} operations`);

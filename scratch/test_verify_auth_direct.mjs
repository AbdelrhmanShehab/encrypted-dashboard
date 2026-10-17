import { verifyAuth } from "../src/utils/authMiddleware.js";

const req = new Request("http://localhost:3001/api/orders", {
  method: "DELETE",
  headers: {
    "Authorization": "Bearer some_dummy_token"
  }
});

const res = await verifyAuth(req);
if (res instanceof Response) {
  console.log("Returned Response status:", res.status);
  console.log("Response body:", await res.json());
} else {
  console.log("Returned user:", res);
}
process.exit(0);

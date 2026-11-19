// Starts the fake Razorpay and Shiprocket servers for the browser tests (playwright.config.ts
// runs this as a "web server"). They're the API tests' own fakes: Node runs the TypeScript
// files directly (type stripping), so there's one copy of each.
import { startFakeRazorpay } from "../../api/test/support/fake-razorpay.ts";
import { startFakeShiprocket } from "../../api/test/support/fake-shiprocket.ts";

const servers = [await startFakeRazorpay(), await startFakeShiprocket()];
console.log("Fake Razorpay (4999) and Shiprocket (4998) are up");

const stop = () => {
  for (const server of servers) server.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

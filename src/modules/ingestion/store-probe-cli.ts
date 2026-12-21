import { probeStoreUrl } from "./store-probe";

async function main() {
  const urls = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  if (urls.length === 0) {
    console.error("Uso: npm run store:probe -- <url1> [url2 ...]");
    process.exit(1);
  }

  const results = [];
  for (const url of urls) {
    const res = await probeStoreUrl(url);
    results.push(res);
  }

  console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

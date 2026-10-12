async function main() {
  try {
    const res = await fetch("http://localhost:3001/api/inspect");
    const json = await res.json();
    console.log("Status:", res.status);
    console.log("Response:", JSON.stringify(json, null, 2));
  } catch (err) {
    console.error("Fetch failed:", err.message);
  }
}
main();

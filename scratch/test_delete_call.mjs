async function testDelete() {
  try {
    const res = await fetch("http://localhost:3001/api/orders", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer fake_token_test"
      },
      body: JSON.stringify({ orderId: "test_order" })
    });
    console.log("Status:", res.status);
    const json = await res.json();
    console.log("Response:", json);
  } catch (err) {
    console.error("Fetch failed:", err);
  }
}
testDelete();

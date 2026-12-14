// Preload for snapshot.test.mjs: Birdeye answers with empty data and the launchpads' own coin lists are down.
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  if (url.host !== "public-api.birdeye.so") return Response.json({}, { status: 404 });
  return Response.json({ success: true, data: { items: [], has_next: false } });
};

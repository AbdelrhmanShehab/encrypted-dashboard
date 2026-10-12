import { initializeApp } from "firebase/app";
import { getFirestore, collection, getDocs } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyCQa6Nx0YPRM6v4A9-mXlIFP0-Gw_MSPCg",
  authDomain: "hedoomyy.firebaseapp.com",
  projectId: "hedoomyy",
  storageBucket: "gs://hedoomyy.firebasestorage.app",
  messagingSenderId: "298566845163",
  appId: "1:298566845163:web:5c284e9ce1f53bc33474ae",
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

async function main() {
  const [statsSnap, logsSnap] = await Promise.all([
    getDocs(collection(db, "productStats")),
    getDocs(collection(db, "activity_logs")),
  ]);

  const statsIds = new Set(statsSnap.docs.map(d => d.id));
  const logs = logsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  console.log(`Checking logs for ${statsIds.size} stats IDs in ${logs.length} logs...`);

  // Map of statId -> log details
  const idToLogInfo = new Map();

  for (const log of logs) {
    const details = log.details || "";
    // Check patterns like:
    // "Permanently deleted product "Chemise #27" (C90NFkM0J4zL55VoRpTg)"
    // "Updated product: Blouse #19 (ID: ...)"
    // or log.productId
    // or json search
    const logStr = JSON.stringify(log);
    for (const statId of statsIds) {
      if (logStr.includes(statId)) {
        if (!idToLogInfo.has(statId)) {
          idToLogInfo.set(statId, []);
        }
        idToLogInfo.get(statId).push(log);
      }
    }
  }

  console.log(`Found log entries for ${idToLogInfo.size} / ${statsIds.size} stat IDs!`);

  // Let's see what patterns appear in the matched logs
  let titleFoundCount = 0;
  const extractedTitles = new Map();

  for (const [id, entries] of idToLogInfo.entries()) {
    let title = null;
    for (const entry of entries) {
      const details = entry.details || "";
      // Match: Permanently deleted product "TITLE" (ID)
      const mDelete = details.match(/deleted product ["']?(.*?)["']? \(/i);
      if (mDelete) {
        title = mDelete[1];
        break;
      }
      // Match: Updated product ...
      const mUpdate = details.match(/updated product:?\s*["']?(.*?)["']?(?:\s*\(|$)/i);
      if (mUpdate) {
        title = mUpdate[1];
        break;
      }
      // Match: Added new product: ...
      const mAdd = details.match(/added new product:?\s*["']?(.*?)["']?(?:\s*\(|$)/i);
      if (mAdd) {
        title = mAdd[1];
        break;
      }
    }
    if (title) {
      titleFoundCount++;
      extractedTitles.set(id, title);
    } else {
      console.log(`ID ${id} matched log but no title extracted:`, entries.map(e => e.details));
    }
  }

  console.log(`Extracted titles from logs for: ${titleFoundCount} / ${statsIds.size}`);

  // What about the remaining IDs not in logs?
  const notInLogs = Array.from(statsIds).filter(id => !idToLogInfo.has(id));
  console.log(`Not in logs count: ${notInLogs.length}`);

  // Also check all log actions to see what other log actions exist
  const actions = {};
  for (const l of logs) {
    actions[l.action] = (actions[l.action] || 0) + 1;
  }
  console.log("Activity log actions:", actions);

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

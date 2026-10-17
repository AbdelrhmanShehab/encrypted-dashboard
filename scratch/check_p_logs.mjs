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
  const logsSnap = await getDocs(collection(db, "activity_logs"));
  const logs = logsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  const productActions = ['Created Product', 'Deleted Product', 'Updated Product', 'Archived Product'];
  const pLogs = logs.filter(l => productActions.includes(l.action));
  console.log(`Total product logs: ${pLogs.length}`);

  // Let's sample different log formats
  const formats = new Set();
  const samplesByAction = {};
  for (const l of pLogs) {
    if (!samplesByAction[l.action]) samplesByAction[l.action] = [];
    if (samplesByAction[l.action].length < 3) {
      samplesByAction[l.action].push({
        details: l.details,
        changes: l.changes,
        user: l.user?.email,
        timestamp: l.timestamp?.toDate ? l.timestamp.toDate() : l.timestamp
      });
    }
  }

  console.log("Sample logs by action:", JSON.stringify(samplesByAction, null, 2));

  // Let's inspect the 47 IDs that were missing titles
  const statsSnap = await getDocs(collection(db, "productStats"));
  const statsIds = new Set(statsSnap.docs.map(d => d.id));

  // Check how many of the 189 deleted product logs have product ID in them
  let deletedWithId = 0;
  const deletedMap = new Map();
  for (const l of pLogs) {
    if (l.action === 'Deleted Product') {
      const match = (l.details || "").match(/Permanently deleted product ["']?(.*?)["']? \((.*?)\)/);
      if (match) {
        deletedWithId++;
        deletedMap.set(match[2], match[1]);
      }
    }
  }
  console.log(`Deleted product logs with ID extracted: ${deletedWithId} / ${pLogs.filter(l => l.action === 'Deleted Product').length}`);

  // How many stats IDs match deletedMap?
  let matchedDeleted = 0;
  for (const sid of statsIds) {
    if (deletedMap.has(sid)) matchedDeleted++;
  }
  console.log(`Stats IDs matched directly from 'Deleted Product' logs: ${matchedDeleted} / ${statsIds.size}`);

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

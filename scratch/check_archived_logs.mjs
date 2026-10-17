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

  const targetId = "XK1DLwz5WXE90IK0I7Ce";
  console.log(`Logs for ${targetId}:`);
  logs.filter(l => JSON.stringify(l).includes(targetId)).forEach(l => {
    console.log(l.timestamp?.toDate ? l.timestamp.toDate() : l.timestamp, l.action, l.details);
  });

  // Also check archived products logs
  const archivedLogs = logs.filter(l => l.action === "Archived Product");
  console.log(`\nArchived Product logs: ${archivedLogs.length}`);
  archivedLogs.slice(0, 10).forEach(l => {
    console.log(l.timestamp?.toDate ? l.timestamp.toDate() : l.timestamp, l.details);
  });

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

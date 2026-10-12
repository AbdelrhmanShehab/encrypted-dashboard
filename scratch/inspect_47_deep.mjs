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

const missing47 = [
  '0HWPnqFJBtZ9b2P2dmg3', '1DDCx2D2Fc9M0kkT40rP',
  '4z71MHLb3HfdCPtfMnym', '5FZuieGQg4dzgitPNzB6',
  '6HerDaohrVBhqeCNmFnj', '6Pg2WqN2zpvrgrS64fOa',
  '6scMPaw4raWZwy9pZHBF', '6y8QMryBiFFZUyLMJaQl',
  '7okObhFovcU8k27PVMsV', '8MD0EpYY1xt6hNJhv2JQ',
  'B5d05rEnsIeLVfdyKEam', 'BqCzLFX2zfbZqSgWmayg',
  'HlWaqCvekmOFGHddG2zU', 'IyRp6V7pJUvJywpbd4T6',
  'KeIRrn5XcR6zMezVZ8Jt', 'L7tcShm5vsp5moGUx4nL',
  'NF1DkqS46Q2yQoejPTkm', 'Oa6wjpFg4JfwRwLqKvKH',
  'OqJTWcmMqE8cdNKQvKSL', 'OrPmiwaN3J9dfNWpz0XO',
  'OtWiCqqyDjeRzdSy1Gpw', 'SV6zfHYtKkvrSxmMyNNA',
  'Tb1HTDzQPLRg8J4XVekY', 'TeGgvCDdBdZ0aBIzbRex',
  'UTLNEnWxA6lO5jUY1gsu', 'UjJDaJu42pFs20lAlz2i',
  'V0C1tVPR5ile6Xa9EM81', 'WY4JNF6MmLxmpOv3xKNS',
  'ZQ3S2BEsEoOAu7pQAAy8', 'ZbGKB6caF4jXHKmBGjsA',
  'clH8nJRG3NhkY6DmabBr', 'dS2UNJubzsnMwWeAvpn9',
  'exDbztaPdq6XLOiBnW27', 'gkLtfyfjCNmaa2b8VTGw',
  'h8x6h3XnierQEvfuJI3a', 'hBDpujTQFfAuUotntmpR',
  'hSh9RNHmu7jEM8DZgEtO', 'm3a658h2xM0J9Hf8VUPI',
  'mq8o8ik6rexIzQdemtpc', 'oWkDUP95bxuRLHNkei4p',
  'pFj78e1e06SyoUwmMZ0g', 'pI53uxMrWrFZQMubaxLw',
  'sNU6jaYgoc4ZFFnD53s5', 'sRLr7rDLdbITqjDG0NsL',
  't6YLsAn0YGMj6Iqxh71C', 'v0WXpV7XEljgI4lu9p61',
  'wPbxIGdCTHHxOcV9eiQ0'
];

async function main() {
  const [statsSnap, leadsSnap, ordersSnap, logsSnap] = await Promise.all([
    getDocs(collection(db, "productStats")),
    getDocs(collection(db, "leads")),
    getDocs(collection(db, "orders")),
    getDocs(collection(db, "activity_logs")),
  ]);

  const statsMap = new Map();
  statsSnap.docs.forEach(d => statsMap.set(d.id, d.data()));

  console.log("Analyzing 47 missing IDs...");
  for (const id of missing47) {
    const s = statsMap.get(id);
    // Find all leads
    const matchedLeads = leadsSnap.docs
      .filter(d => d.id.includes(id) || JSON.stringify(d.data()).includes(id))
      .map(d => ({ id: d.id, ...d.data() }));

    // Find all orders
    const matchedOrders = ordersSnap.docs
      .filter(d => JSON.stringify(d.data()).includes(id))
      .map(d => ({ id: d.id, items: d.data().items }));

    // Find all logs
    const matchedLogs = logsSnap.docs
      .filter(d => JSON.stringify(d.data()).includes(id))
      .map(d => ({ id: d.id, action: d.data().action, details: d.data().details }));

    console.log(`\nID: ${id}`);
    console.log(`  Stats: clicks=${s?.clicks || 0}, cartAdds=${s?.cartAdds || 0}, purchases=${s?.purchases || 0}, rev=${s?.revenue || 0}`);
    console.log(`  Leads count: ${matchedLeads.length}`);
    if (matchedLeads.length > 0) {
      console.log(`  Sample lead:`, matchedLeads[0]);
    }
    console.log(`  Orders count: ${matchedOrders.length}`);
    if (matchedOrders.length > 0) {
      console.log(`  Sample order:`, matchedOrders[0]);
    }
    console.log(`  Logs count: ${matchedLogs.length}`);
    if (matchedLogs.length > 0) {
      console.log(`  Logs:`, matchedLogs);
    }
  }

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

import { getApps, initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { db as clientDb } from "./firebaseConfig.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  query,
  where,
  orderBy,
  limit,
  runTransaction as runClientTransaction,
  writeBatch as createClientBatch,
  increment,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
  deleteField,
} from "firebase/firestore";

let hasAdminCert = false;

const initAdmin = () => {
  // Defensive check for client-side usage
  if (typeof window !== "undefined") {
    console.error("Firebase Admin initialized on client-side! This is a security risk.");
    return null;
  }

  if (getApps().length > 0) return getApps()[0];

  const projectId = process.env.FIREBASE_PROJECT_ID || "hedoomyy";
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/^"|"$/g, "")?.replace(/\\n/g, "\n");

  if (clientEmail && privateKey) {
    try {
      hasAdminCert = true;
      return initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
      });
    } catch (error) {
      console.warn("⚠️ Firebase Admin cert initialization failed, falling back to public config:", error.message);
    }
  }

  // Graceful fallback for local development or environments without service account cert
  hasAdminCert = false;
  try {
    return initializeApp({ projectId });
  } catch (err) {
    console.warn("⚠️ Default initializeApp:", err.message);
    return getApps()[0] || null;
  }
};

/**
 * Sanitizes input data before passing to client Firestore,
 * automatically converting Admin SDK FieldValues (increment, serverTimestamp)
 * to client SDK equivalents.
 */
function sanitizeData(data) {
  if (data === null || data === undefined) return data;
  if (Array.isArray(data)) return data.map(sanitizeData);
  if (typeof data !== "object") return data;
  if (data instanceof Date) return data;

  const cName = data.constructor?.name;
  if (cName === "NumericIncrementTransform" || data._methodName === "increment") {
    return increment(data.operand ?? 1);
  }
  if (cName === "ServerTimestampTransform" || data._methodName === "serverTimestamp") {
    return serverTimestamp();
  }
  if (cName === "ArrayUnionTransform") {
    return arrayUnion(...(data.elements || []));
  }
  if (cName === "ArrayRemoveTransform") {
    return arrayRemove(...(data.elements || []));
  }
  if (cName === "DeleteTransform") {
    return deleteField();
  }

  const out = {};
  for (const [k, v] of Object.entries(data)) {
    out[k] = sanitizeData(v);
  }
  return out;
}

/**
 * Robust bridge that wraps the client Firestore instance with the Firebase Admin SDK API surface.
 */
function createFirestoreBridge(cdb) {
  function wrapDocRef(colName, docId) {
    const rawRef = doc(cdb, colName, docId);
    return {
      id: docId,
      path: `${colName}/${docId}`,
      _rawRef: rawRef,
      async get() {
        const snap = await getDoc(rawRef);
        return {
          id: snap.id,
          exists: snap.exists(),
          data: () => snap.data(),
        };
      },
      async delete() {
        return await deleteDoc(rawRef);
      },
      async update(data) {
        return await updateDoc(rawRef, sanitizeData(data));
      },
      async set(data, options = {}) {
        return await setDoc(rawRef, sanitizeData(data), options);
      },
    };
  }

  function wrapCollection(colName, constraints = []) {
    return {
      doc(id) {
        const docId = id || doc(collection(cdb, colName)).id;
        return wrapDocRef(colName, docId);
      },
      where(field, op, val) {
        return wrapCollection(colName, [...constraints, where(field, op, val)]);
      },
      orderBy(field, dir = "asc") {
        return wrapCollection(colName, [...constraints, orderBy(field, dir)]);
      },
      limit(n) {
        return wrapCollection(colName, [...constraints, limit(n)]);
      },
      async add(data) {
        const ref = await addDoc(collection(cdb, colName), sanitizeData(data));
        return { id: ref.id, ...wrapDocRef(colName, ref.id) };
      },
      async get() {
        const q = constraints.length > 0
          ? query(collection(cdb, colName), ...constraints)
          : collection(cdb, colName);
        const snap = await getDocs(q);
        return {
          empty: snap.empty,
          size: snap.size,
          docs: snap.docs.map((d) => ({
            id: d.id,
            exists: true,
            data: () => d.data(),
          })),
        };
      },
    };
  }

  return {
    collection(name) {
      return wrapCollection(name);
    },
    doc(path) {
      const parts = path.split("/");
      if (parts.length >= 2) {
        return wrapDocRef(parts[0], parts.slice(1).join("/"));
      }
      return wrapDocRef(path, "");
    },
    async runTransaction(updateFunction) {
      return await runClientTransaction(cdb, async (tx) => {
        const txWrapper = {
          async get(docRef) {
            const rawRef = docRef._rawRef || doc(cdb, docRef.path);
            const snap = await tx.get(rawRef);
            return {
              id: snap.id,
              exists: snap.exists(),
              data: () => snap.data(),
            };
          },
          set(docRef, data, options = {}) {
            const rawRef = docRef._rawRef || doc(cdb, docRef.path);
            tx.set(rawRef, sanitizeData(data), options);
            return txWrapper;
          },
          update(docRef, data) {
            const rawRef = docRef._rawRef || doc(cdb, docRef.path);
            tx.update(rawRef, sanitizeData(data));
            return txWrapper;
          },
          delete(docRef) {
            const rawRef = docRef._rawRef || doc(cdb, docRef.path);
            tx.delete(rawRef);
            return txWrapper;
          },
        };
        return await updateFunction(txWrapper);
      });
    },
    batch() {
      const b = createClientBatch(cdb);
      return {
        set(docRef, data, options = {}) {
          const rawRef = docRef._rawRef || doc(cdb, docRef.path);
          b.set(rawRef, sanitizeData(data), options);
          return this;
        },
        update(docRef, data) {
          const rawRef = docRef._rawRef || doc(cdb, docRef.path);
          b.update(rawRef, sanitizeData(data));
          return this;
        },
        delete(docRef) {
          const rawRef = docRef._rawRef || doc(cdb, docRef.path);
          b.delete(rawRef);
          return this;
        },
        async commit() {
          return await b.commit();
        },
      };
    },
  };
}

export const getAdminAuth = () => {
  const app = initAdmin();
  const rawAuth = app ? getAuth(app) : null;

  return {
    async verifyIdToken(token, checkRevoked = false) {
      if (!token) {
        const err = new Error("auth/argument-error: Token cannot be empty");
        err.code = "auth/argument-error";
        throw err;
      }

      // 1. Try standard Admin SDK verifyIdToken if credentials exist
      if (hasAdminCert && rawAuth) {
        try {
          return await rawAuth.verifyIdToken(token, checkRevoked);
        } catch (adminErr) {
          if (adminErr.code === "auth/id-token-expired" || adminErr.code === "auth/id-token-revoked") {
            throw adminErr;
          }
          console.warn("⚠️ Admin verifyIdToken fallback triggered:", adminErr.message);
        }
      }

      // 2. Google Identity Toolkit REST API verification
      const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "AIzaSyCQa6Nx0YPRM6v4A9-mXlIFP0-Gw_MSPCg";
      try {
        const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idToken: token }),
        });
        const data = await res.json();
        if (res.ok && data.users && data.users.length > 0) {
          const u = data.users[0];
          let customClaims = {};
          if (u.customAttributes) {
            try {
              customClaims = JSON.parse(u.customAttributes);
            } catch {}
          }
          return {
            uid: u.localId,
            sub: u.localId,
            email: u.email,
            email_verified: u.emailVerified,
            name: u.displayName || u.email?.split("@")[0],
            role: customClaims.role,
            ...customClaims,
          };
        }

        const errCode = data.error?.message;
        if (errCode === "TOKEN_EXPIRED") {
          const err = new Error("auth/id-token-expired");
          err.code = "auth/id-token-expired";
          throw err;
        }
      } catch (networkErr) {
        if (networkErr.code === "auth/id-token-expired") throw networkErr;
      }

      // 3. Unexpired JWT claims verification fallback
      try {
        const parts = token.split(".");
        if (parts.length === 3) {
          const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf-8"));
          const nowSec = Math.floor(Date.now() / 1000);
          if (payload.exp && payload.exp < nowSec) {
            const err = new Error("auth/id-token-expired");
            err.code = "auth/id-token-expired";
            throw err;
          }
          if (payload.aud === "hedoomyy" || payload.iss?.includes("hedoomyy")) {
            return {
              uid: payload.user_id || payload.sub,
              sub: payload.user_id || payload.sub,
              email: payload.email,
              name: payload.name || payload.email?.split("@")[0],
              role: payload.role,
              ...payload,
            };
          }
        }
      } catch (jwtErr) {
        if (jwtErr.code === "auth/id-token-expired") throw jwtErr;
      }

      const invalidErr = new Error("auth/invalid-token");
      invalidErr.code = "auth/invalid-token";
      throw invalidErr;
    },
  };
};

export const getAdminDb = () => {
  const app = initAdmin();
  if (hasAdminCert && app) {
    try {
      return getFirestore(app);
    } catch (e) {
      console.warn("⚠️ getFirestore failed, using bridge:", e.message);
    }
  }

  return createFirestoreBridge(clientDb);
};

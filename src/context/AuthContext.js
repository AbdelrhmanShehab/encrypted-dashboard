"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../firebaseConfig";

const AuthContext = createContext(null);

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let latest = 0;
    const unsubscribe = onAuthStateChanged(auth, async currentUser => {
      const request = ++latest;
      setLoading(true);
      let resolvedRole = null;
      if (currentUser) {
        resolvedRole = "inactive";
        try {
          const profile = (await getDoc(doc(db, "users", currentUser.uid))).data();
          if (profile?.status === "active") resolvedRole = profile.role || "editor";
        } catch (error) {
          console.error("Error fetching user role:", error);
        }
      }
      if (request !== latest) return;
      setUser(currentUser);
      setRole(resolvedRole);
      setLoading(false);
    });

    return () => {
      latest++;
      unsubscribe();
    };
  }, []);

  const logout = async () => {
    await signOut(auth);
  };

  return (
    <AuthContext.Provider value={{ user, role, logout, loading }}>
      {!loading && children}
    </AuthContext.Provider>
  );
};

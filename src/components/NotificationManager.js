"use client";

import { useEffect } from "react";
import { firebaseConfig, messaging } from "../firebaseConfig";
import { getToken, onMessage } from "firebase/messaging";

export default function NotificationManager() {
  useEffect(() => {
    if (messaging && typeof window !== "undefined" && "serviceWorker" in navigator) {
      const registerServiceWorker = async () => {
        try {
          const config = Object.entries(firebaseConfig).filter(([, value]) => Boolean(value));
          const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js?" + new URLSearchParams(config));
          console.log("Service Worker registered with scope:", registration.scope);

          if (messaging && Notification.permission === "granted") {
            try {
              const token = await getToken(messaging, {
                vapidKey: process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY,
                serviceWorkerRegistration: registration,
              });
              if (token) {
                console.log("FCM registration ready.");
              } else {
                console.log("No registration token available.");
              }
            } catch (tokenError) {
              console.error("Error retrieving FCM token:", tokenError);
            }
          }
        } catch (err) {
          console.error("Service Worker registration failed:", err);
        }
      };

      registerServiceWorker();

      if (messaging) {
        const unsubscribe = onMessage(messaging, (payload) => {
          console.log("Foreground message received:", payload);
          // Foreground notifications are handled by the browser if the user has permitted them
          // But we can also show a custom UI or trigger the sound here if needed.
          // However, Header.js is already listening to Firestore, which is more "real-time" for orders.
        });
        return () => unsubscribe();
      }
    }
  }, []);

  return null;
}

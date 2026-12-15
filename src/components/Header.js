"use client";
import InfoTip from "./InfoTip";

import Image from "next/image";
import darkmode from "../../public/icons/dark-mode-icon.svg";
import lightmode from "../../public/icons/light-mode-icon.svg";
import useTheme from "../context/ThemeContext";
import { useAuth } from "../context/AuthContext";
import { useRouter } from "next/navigation";
import { memo, useState, useMemo, useEffect } from "react";
import { collection, query, orderBy, limit } from "firebase/firestore";
import { useCollection } from "react-firebase-hooks/firestore";
import { db } from "../firebaseConfig";

const Header = memo(function Header({ toggleSidebar }) {
  const { user, role, logout } = useAuth();
  const { togglemode, setToggleMode } = useTheme();
  const router = useRouter();
  const [showNotifications, setShowNotifications] = useState(false);
  const [lastSeen, setLastSeen] = useState(0);
  const [toast, setToast] = useState(null);

  /* NOTIFICATION PERMISSION AND AUDIO UNLOCK */
  useEffect(() => {
    const unlockAudio = async () => {
      // 1. Unlock HTML built-in audio
      const silentAudio = new Audio("/notification.mp3");
      silentAudio.volume = 0;
      
      // 2. Unlock Web Audio API
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }
      }

      try {
        await silentAudio.play();
        silentAudio.pause();
        
        // SET GLOBAL FLAG
        window.isAudioUnlocked = true;
        console.log("✅ Audio Engine Unlocked.");
        
        window.removeEventListener("click", unlockAudio, true);
        window.removeEventListener("touchstart", unlockAudio, true);
      } catch (e) {
        // Keep listening
      }
    };

    window.addEventListener("click", unlockAudio, true);
    window.addEventListener("touchstart", unlockAudio, true);

    return () => {
      window.removeEventListener("click", unlockAudio, true);
      window.removeEventListener("touchstart", unlockAudio, true);
    };
  }, []);

  /* HELPER TO PLAY NOTIFICATION SOUND */
  const playNotificationSound = () => {
    const isEnabled = localStorage.getItem("notificationsEnabled") === "true";
    if (!isEnabled) {
      console.log("Notifications not enabled in settings");
      return;
    }

    const audio = new Audio("/notification.mp3");
    audio.play()
      .then(() => console.log("Notification sound played successfully"))
      .catch(e => {
        console.warn("Notification sound play failed. User might need to click 'Enable Notifications' in sidebar.", e);
      });
  };

  /* INITIALIZE LAST SEEN FROM LOCALSTORAGE */
  useEffect(() => {
    const saved = localStorage.getItem("lastSeenOrderTime");
    if (saved) setLastSeen(parseInt(saved));
    else {
      // First time, set to now to avoid back-filling old notifications
      const now = Date.now();
      setLastSeen(now);
      localStorage.setItem("lastSeenOrderTime", now.toString());
    }
  }, []);

  /* REAL-TIME ORDERS FOR NOTIFICATIONS */
  const notificationsQuery = useMemo(() => {
    if (!user) return null;
    return query(
      collection(db, "orders"),
      orderBy("createdAt", "desc"),
      limit(5)
    );
  }, [user]);

  const [snapshot] = useCollection(notificationsQuery);

  const notifications = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  }, [snapshot]);

  /* TRIGGER NOTIFICATION SOUND AND BROWSER NOTIFICATION */
  useEffect(() => {
    if (!notifications.length || lastSeen === 0) return;

    const newestOrder = notifications[0];
    const createdAt = newestOrder.createdAt?.toMillis() || 0;

    if (createdAt > lastSeen) {
      // Play sound via helper
      playNotificationSound();

      // Browser Notification
      const isEnabled = localStorage.getItem("notificationsEnabled") === "true";
      if (isEnabled) {
        // 1. Show In-App Toast (Reliable for mobile foreground)
        setToast({
          id: newestOrder.id,
          title: "🛒 New Order",
          body: `Order #${newestOrder.id.slice(0, 6).toUpperCase()} — ${newestOrder.totals?.total || 0} EGP`
        });
        // Auto-dismiss toast after 6 seconds
        setTimeout(() => setToast(null), 6000);

        // 2. Try System Notification (Reliable for Desktop)
        if ("Notification" in window && Notification.permission === "granted") {
          try {
            const n = new Notification("🛒 New Order", {
              body: `Order #${newestOrder.id.slice(0, 6).toUpperCase()}\nTotal: ${newestOrder.totals?.total || 0} EGP`,
              icon: "/icon-192.png",
              silent: false,
            });
            n.onclick = () => {
              window.focus();
              router.push("/orders");
            };
          } catch (e) {
            console.error("Browser notification failed:", e);
          }
        }
      }
      
      // We don't update lastSeen here because that would reset the counter.
      // The counter logic in pendingCount handles it.
    }
  }, [notifications, lastSeen]);

  const pendingCount = useMemo(() => {
    return notifications.filter(n => {
      const isPending = n.status === "pending";
      const createdAt = n.createdAt?.toMillis() || 0;
      return isPending && createdAt > lastSeen;
    }).length;
  }, [notifications, lastSeen]);

  const handleToggleNotifications = () => {
    const newest = notifications[0]?.createdAt?.toMillis() || Date.now();
    if (!showNotifications) {
      // Opening
      setShowNotifications(true);
      setLastSeen(newest);
      localStorage.setItem("lastSeenOrderTime", newest.toString());
    } else {
      setShowNotifications(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    router.push("/login");
  };

  return (
    <header className="bg-white border-b border-gray-200 dark:border-gray-800 dark:bg-[#0a0a0a] relative z-50">
      <div className="w-[95%] m-auto flex justify-between items-center h-[64px]">

        {user && (
          <button type="button" onClick={toggleSidebar} className="header-icon-button" aria-label="Toggle sidebar">
            <span className="sidebar-toggle-icon" aria-hidden="true" />
          </button>
        )}

        <div className="flex items-center gap-4">

          {/* NOTIFICATION BELL */}
          {user && (
            <div className="relative">
              <button
                onClick={handleToggleNotifications}
                className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors relative"
              >
                <svg className="w-6 h-6 text-gray-600 dark:text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                </svg>
                {pendingCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-4 h-4 bg-rose-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center animate-pulse">
                    {pendingCount}
                  </span>
                )}
              </button>

              {/* DROPDOWN */}
              {showNotifications && (
                <>
                  <div
                    className="fixed inset-0 z-0"
                    onClick={() => setShowNotifications(false)}
                  />
                  <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-[#0a0a0a] rounded-2xl shadow-2xl border border-gray-100 dark:border-gray-800 py-2 z-10 animate-in fade-in slide-in-from-top-2 duration-200">
                    <div className="px-4 py-2 border-b border-gray-100 dark:border-gray-800 flex justify-between items-center">
                      <h3 className="font-bold text-gray-900 dark:text-white">Recent Orders<InfoTip label="Recent Orders" /></h3>
                      {pendingCount > 0 && <span className="text-[10px] font-bold text-rose-500 uppercase tracking-wider">{pendingCount} New</span>}
                    </div>
                    <div className="max-h-96 overflow-y-auto">
                      {notifications.length === 0 ? (
                        <div className="p-8 text-center text-gray-400 text-sm">No recent orders</div>
                      ) : (
                        notifications.map(notif => (
                          <div
                            key={notif.id}
                            onClick={() => {
                              router.push("/orders");
                              setShowNotifications(false);
                            }}
                            className="px-4 py-3 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer border-b border-gray-50 dark:border-gray-800 last:border-none transition-colors"
                          >
                            <div className="flex justify-between items-start mb-1">
                              <span className="text-xs font-bold text-gray-900 dark:text-white">#{notif.id.slice(0, 6).toUpperCase()}</span>
                              <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded ${notif.status === 'pending' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'
                                }`}>
                                {notif.status}
                              </span>
                            </div>
                            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                              {notif.delivery?.firstName} {notif.delivery?.lastName} — {notif.totals?.total} EGP
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                    <div
                      onClick={() => {
                        router.push("/orders");
                        setShowNotifications(false);
                      }}
                      className="mt-2 mx-4 mb-2 p-2 text-center text-xs font-bold text-gray-500 hover:text-black dark:text-gray-400 dark:hover:text-white bg-gray-50 dark:bg-gray-800 rounded-xl cursor-pointer transition-all"
                    >
                      View All Orders
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          <button type="button" onClick={() => setToggleMode(!togglemode)} className="header-icon-button" aria-label={togglemode ? "Switch to light mode" : "Switch to dark mode"}>
            <Image
              src={togglemode ? lightmode : darkmode}
              width={22}
              height={22}
              alt=""
              className="dark:invert"
            />
          </button>

          {user && (
            <>
              <div className="hidden md:flex flex-col items-end">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest leading-none mb-1">
                  {role || "User"}
                </span>
                <span className="text-sm font-semibold text-gray-700 dark:text-gray-200 leading-none">
                  {user.email?.split('@')[0]}
                </span>
              </div>
              <button
                onClick={handleLogout}
                className="w-10 h-10 flex items-center justify-center bg-gray-50 dark:bg-gray-800 rounded-full hover:bg-rose-50 hover:text-rose-600 transition-all group"
                title="Logout"
              >
                <svg className="w-5 h-5 group-hover:scale-110 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                </svg>
              </button>
            </>
          )}
        </div>
      </div>

      {/* MOBILE FRIENDLY TOAST */}
      {toast && (
        <div 
          onClick={() => {
            router.push("/orders");
            setToast(null);
          }}
          className="fixed top-4 left-1/2 -translate-x-1/2 w-[90%] max-w-sm bg-white dark:bg-[#0a0a0a] border border-indigo-100 dark:border-indigo-900/50 shadow-2xl rounded-2xl p-4 z-[9999] flex items-center gap-4 animate-in slide-in-from-top-4 duration-300 cursor-pointer hover:scale-[1.02] transition-transform"
        >
          <div className="w-12 h-12 bg-indigo-50 dark:bg-indigo-900/20 rounded-xl flex items-center justify-center flex-shrink-0">
            <svg className="w-6 h-6 text-indigo-600 dark:text-indigo-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-gray-900 dark:text-white truncate">{toast.title}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{toast.body}</p>
          </div>
          <button 
            onClick={(e) => {
              e.stopPropagation();
              setToast(null);
            }}
            className="p-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors"
          >
            <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}
    </header>
  );
});

export default Header;
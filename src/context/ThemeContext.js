// context/ThemeContext.jsx
"use client";
import { createContext, useContext, useEffect, useState } from "react";

const ThemeContext = createContext();

export const ThemeProvider = ({ children }) => {
  // Encrypted's dark interface is the default. Keep an explicit saved light
  // preference so existing users can still opt out from the theme toggle.
  const [togglemode, setToggleMode] = useState(true);

  // On load, get from localStorage
  useEffect(() => {
    const storedMode = localStorage.getItem("darkMode");
    const isDark = storedMode !== "false";
    setToggleMode(isDark);
    document.documentElement.classList.toggle("dark", isDark);
  }, []);

  // On change, update localStorage and <html> class
  useEffect(() => {
    document.documentElement.classList.toggle("dark", togglemode);
  }, [togglemode]);

  function changeTheme(isDark) {
    localStorage.setItem("darkMode", String(isDark));
    setToggleMode(isDark);
  }

  return (
    <ThemeContext.Provider value={{ togglemode, setToggleMode: changeTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export default function useTheme() {
  return useContext(ThemeContext);
}

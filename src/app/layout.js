// app/layout.js
import "./globals.css";
import ClientLayout from "../components/ClientLayout";
import { ThemeProvider } from "../context/ThemeContext";
import { UserProvider } from "../context/UserContext";
import { AuthProvider } from "../context/AuthContext";
import NotificationManager from "../components/NotificationManager";

export const metadata = {
  title: "Encrypted Dashboard",
  description: "Encrypted admin: manage orders, products and finance in one place",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className="bg-[#fafafa] dark:bg-[#0a0a0a]">
      <head>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@300;400;500;600;700&display=swap" />
        <link rel="manifest" href="/manifest.json" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="theme-color" content="#000000" />
      </head>
      <body className="antialiased">
        <AuthProvider>
          <ThemeProvider>
            <UserProvider>
              <NotificationManager />
              <ClientLayout>{children}</ClientLayout>
            </UserProvider>
          </ThemeProvider>
        </AuthProvider>
      </body>
    </html>
  );
}

// app/layout.js
import { IBM_Plex_Sans, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import ClientLayout from "../components/ClientLayout";
import { ThemeProvider } from "../context/ThemeContext";
import { UserProvider } from "../context/UserContext";
import { AuthProvider } from "../context/AuthContext";
import NotificationManager from "../components/NotificationManager";

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-plex-sans",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
});

export const metadata = {
  title: "Encrypted Dashboard",
  description: "Encrypted admin: manage orders, products and finance in one place",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className="bg-[#fafafa] dark:bg-[#0a0a0a]">
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="theme-color" content="#000000" />
      </head>
      <body className={`${plexSans.variable} ${plexMono.variable} antialiased`}>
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

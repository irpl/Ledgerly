import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import localFont from "next/font/local";
import { ServiceWorkerRegister } from "@/components/sw-register";
import { THEMES, THEME_COOKIE, isThemeId, type ThemeId } from "@/lib/themes";
import { APP_VERSION } from "@/lib/version";
import "./globals.css";

// Kept in the repo so a build doesn't need Google's servers.
const firaSans = localFont({
  variable: "--font-fira-sans",
  src: [
    { path: "./fonts/fira-sans-400.woff2", weight: "400" },
    { path: "./fonts/fira-sans-500.woff2", weight: "500" },
    { path: "./fonts/fira-sans-600.woff2", weight: "600" },
    { path: "./fonts/fira-sans-700.woff2", weight: "700" },
  ],
});

const firaCode = localFont({
  variable: "--font-fira-code",
  src: "./fonts/fira-code.woff2",
  weight: "300 700",
});

export const metadata: Metadata = {
  title: { default: "Ledgerly", template: "%s · Ledgerly" },
  description: "Personal finance tracker",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Ledgerly",
  },
  icons: {
    apple: "/icons/apple-touch-icon.png",
  },
};

async function currentTheme(): Promise<ThemeId> {
  const value = (await cookies()).get(THEME_COOKIE)?.value;
  return isThemeId(value) ? value : "default";
}

export async function generateViewport(): Promise<Viewport> {
  return { themeColor: THEMES[await currentTheme()].background };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme={await currentTheme()}
      className={`${firaSans.variable} ${firaCode.variable} h-full antialiased dark`}
    >
      <body className="min-h-full flex flex-col">
        <ServiceWorkerRegister version={APP_VERSION} />
        {children}
      </body>
    </html>
  );
}

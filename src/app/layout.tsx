import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Fira_Sans, Fira_Code } from "next/font/google";
import { ServiceWorkerRegister } from "@/components/sw-register";
import { THEMES, THEME_COOKIE, isThemeId, type ThemeId } from "@/lib/themes";
import "./globals.css";

const firaSans = Fira_Sans({
  variable: "--font-fira-sans",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
});

const firaCode = Fira_Code({
  variable: "--font-fira-code",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "Ledgerly",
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
        <ServiceWorkerRegister />
        {children}
      </body>
    </html>
  );
}

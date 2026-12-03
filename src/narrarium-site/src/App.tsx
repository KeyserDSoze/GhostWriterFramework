import { RouterProvider } from "react-router-dom";
import { ThemeProvider } from "@/components/layout/ThemeProvider";
import { Toaster } from "@/components/ui/toaster";
import { UpdatePrompt } from "@/components/layout/UpdatePrompt";
import { UpdateSplash } from "@/components/layout/UpdateSplash";
import { InstallPrompt } from "@/components/layout/InstallPrompt";
import { router } from "@/router";
import { useAppliedPalette } from "@/theme/paletteStore";

export default function App() {
  useAppliedPalette();
  return (
    <ThemeProvider>
      <RouterProvider router={router} />
      <UpdatePrompt />
      <UpdateSplash />
      <InstallPrompt />
      <Toaster />
    </ThemeProvider>
  );
}

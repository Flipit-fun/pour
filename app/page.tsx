import Header from "./components/Header";
import Hero from "./components/Hero";
import HookSection from "./components/HookSection";
import Coins from "./components/Coins";
import Footer from "./components/Footer";
import LaunchModal from "./components/LaunchModal";
import { LaunchModalProvider } from "./components/LaunchModalContext";

export default function Home() {
  return (
    <LaunchModalProvider>
      <Header />
      <main>
        <Hero />
        <HookSection />
        <Coins />
      </main>
      <Footer />
      <LaunchModal />
    </LaunchModalProvider>
  );
}

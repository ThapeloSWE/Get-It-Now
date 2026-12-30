import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "About Get It Now",
  description: "Learn about the Get It Now local marketplace.",
};

export default function AboutPage() {
  return (
    <main className="about-page shell">
      <p className="admin-eyebrow">ABOUT GET IT NOW</p>
      <h1>Local shopping, closer to home.</h1>
      <p className="about-page-intro">
        Get It Now connects customers with local stores and service providers, with
        ordering and delivery options shown for the areas we serve.
      </p>
      <section className="about-page-card">
        <h2>Built around local businesses</h2>
        <p>
          Browse available local vendors, explore their current listings, and place
          orders through the marketplace. Vendors and delivery partners complete
          their applications and required reviews before being activated.
        </p>
      </section>
      <section className="about-page-card">
        <h2>Corporate ownership and operations</h2>
        <p>
          Get It Now is operated by Get It Now Online Logistics (Pty) Ltd and is
          directly owned by Stevens Daystar Industries (Pty) Ltd. Intellectual
          property developed specifically for this platform is subject to valid
          ownership, licence and contractor assignment arrangements.
        </p>
      </section>
      <div className="about-page-actions">
        <Link href="/stores">Browse local stores</Link>
        <Link href="/vendor">Register a store</Link>
      </div>
    </main>
  );
}

export function BrandLogo({ theme = "dark" }: Readonly<{ theme?: "light" | "dark" }>) {
  return (
    <span className="brand-logo-frame" data-logo-theme={theme}>
      <img
        className="brand-logo-image"
        src={theme === "light" ? "/day-logo-trimmed.png" : "/night-logo-trimmed.png"}
        alt="Get It Now"
        width={249}
        height={230}
      />
    </span>
  );
}

import { CartProvider } from "../../components/cart/CartProvider";
import { CheckoutForm } from "../../components/customer/CheckoutForm";

export default function CheckoutPage() {
  return <CartProvider><main className="shell"><CheckoutForm /></main></CartProvider>;
}

import { CartProvider } from "../../components/cart/CartProvider";
import { CartPage } from "../../components/cart/CartPage";

export default function CartRoute() {
  return <CartProvider><CartPage /></CartProvider>;
}

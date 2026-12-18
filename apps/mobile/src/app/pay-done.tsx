import { useEffect } from "react";

import { Splash } from "@/components/Splash";
import { goBack } from "@/lib/navigation";

/**
 * The payment page sends the buyer back to this address when they finish. The payment screen that opened it handles the result
 * (it closes the page and checks the payment), so this only makes sure the buyer is never left on an unknown screen.
 */
export default function PayDone() {
  useEffect(() => { goBack(); }, []);
  return <Splash />;
}

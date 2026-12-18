// The web address itself opens the admin portal: signed out people see the login page, signed in admins their dashboard.
// The public Price Board is at /prices.
import { redirect } from 'next/navigation';

export default function Home() {
  redirect('/admin');
}

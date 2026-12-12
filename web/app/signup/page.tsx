import { conGoogle } from "@/lib/auth";
import { AuthForm } from "../auth-form";

export default function SignupPage() {
  return <AuthForm mode="signup" google={conGoogle()} />;
}

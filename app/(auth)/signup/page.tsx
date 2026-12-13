import { SignupForm } from "@/components/auth/signup-form";

export const metadata = { title: "Sign up — NutrifyMe" };

export default function SignupPage() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-extrabold">Create your account</h1>
        <p className="text-sm font-medium text-muted-foreground">
          Two minutes of setup, then a plan built around your kitchen.
        </p>
      </div>
      <SignupForm />
    </div>
  );
}

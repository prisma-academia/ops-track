"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { FormField } from "@/components/form-field";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Checkbox } from "@/components/ui/checkbox";
import Link from "next/link";


const Schema = z.object({
  email: z.email(),
  password: z.string().min(1),
});
type Values = z.infer<typeof Schema>;

export function AdminLoginForm() {
  const t = useTranslations("auth");
  const { register, handleSubmit, formState } = useForm<Values>({
    resolver: zodResolver(Schema),
  });

  const onSubmit = handleSubmit(async (values) => {
    const res = await apiPost<{ redirect: string }>("/api/auth/login", values);
    if (res.error) {
      toast.error(res.error.message);
      return;
    }
    if (res.data?.redirect) window.location.assign(res.data.redirect);
  });

  return (
    <form onSubmit={onSubmit}>
      <FieldGroup className="gap-5">
<div className="flex flex-col gap-4">
          <FormField label={t("email")} htmlFor="email" required error={formState.errors.email?.message}>
            <Input id="email" type="email" placeholder="you@company.com" autoComplete="email" className="h-10" {...register("email")} />
          </FormField>
          <FormField label={t("password")} htmlFor="password" required error={formState.errors.password?.message}>
            <PasswordInput id="password" placeholder="Enter your password" autoComplete="current-password" className="h-10" {...register("password")} />
          </FormField>
        </div>

        <Field orientation="horizontal" className="justify-between">
          <div className="flex items-center gap-3">
            <Checkbox
              id="terms"
              defaultChecked
              className="cursor-pointer"
            />
            <FieldLabel
              htmlFor="terms"
              className="text-sm text-primary font-normal cursor-pointer"
            >
              Remember this device
            </FieldLabel>
          </div>
          <Link
            href="/admin/auth/forgot-password"
            className="text-sm text-card-foreground font-medium text-end"
          >
            Forgot password?
          </Link>
        </Field>
        
        <Field className="gap-4">
          <Button type="submit" size="lg" disabled={formState.isSubmitting} className="h-10 w-full cursor-pointer">
            {formState.isSubmitting ? t("signingIn") : t("signIn")}
          </Button>
        </Field>
      </FieldGroup>
    </form>
  );
}


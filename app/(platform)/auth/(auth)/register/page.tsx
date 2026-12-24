import { RegisterWizard } from "./wizard";
import { AuthLayoutWrapper } from "@/components/auth-layout-wrapper";
import { urls } from "@/lib/hosts";

export default function RegisterPage() {
  // SS-002: show the owner the address their team will use, e.g. acme.<apex>.
  const workspaceHost = urls.tenant("__slug__", "").replace(/^https?:\/\//, "");
  return (
    <AuthLayoutWrapper
      gridClassName="lg:grid-cols-[4fr_6fr] xl:grid-cols-[4.5fr_7.5fr]"
      cardContainerClassName="lg:justify-stretch"
    >
      <RegisterWizard workspaceHost={workspaceHost} />
    </AuthLayoutWrapper>
  );
}

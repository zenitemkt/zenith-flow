import { redirect } from "next/navigation";

/** Cadastro aberto foi fechado: a equipe entra por convite (/convite) e o cliente pelo link de autocadastro. */
export default function SignupPage() {
  redirect("/login");
}

"use client";

/** Boas-vindas antes do formulário (checkout do START e autocadastro de cliente). */
export function WelcomeModal({ variant, onStart }: { variant: "start" | "cadastro"; onStart: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/60 p-4 backdrop-blur-sm">
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl bg-white text-center shadow-2xl">
        <div className="bg-gradient-to-br from-[#F84C12] to-[#FF8A3D] px-6 pb-8 pt-10 text-white">
          <p className="text-5xl">🎉</p>
          <h2 className="mt-3 text-2xl font-bold leading-tight" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>
            Que alegria ter você com a gente!
          </h2>
        </div>
        <div className="flex flex-col gap-3 px-6 py-6 text-sm text-[#475467]">
          <p>
            Você escolheu a Zenite para cuidar do marketing da sua empresa, e toda a equipe ficou muito feliz com isso. A partir de agora, a gente
            trabalha lado a lado para o seu negócio ser encontrado por mais clientes.
          </p>
          <p>
            {variant === "start"
              ? "Para começar, precisamos de alguns dados seus e da empresa. Leva uns 3 minutos e, no final, você já faz o pagamento por aqui mesmo."
              : "Para começar, precisamos de algumas informações sobre você e a empresa. Leva uns 3 minutos."}
          </p>
          <button
            type="button"
            onClick={onStart}
            className="mt-2 h-12 rounded-xl bg-[#F84C12] text-base font-bold text-white transition hover:brightness-110"
          >
            Começar a preencher o formulário
          </button>
        </div>
      </div>
    </div>
  );
}

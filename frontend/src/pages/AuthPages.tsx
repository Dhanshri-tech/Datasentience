import { SignIn, SignUp } from "@clerk/react";
import { Activity, Cpu, ShieldCheck, Siren } from "lucide-react";

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen bg-page">
      <div className="relative hidden flex-1 overflow-hidden border-r border-line lg:flex">
        <img src="https://images.unsplash.com/photo-1558494949-ef010cbdcc31?auto=format&fit=crop&w=1400&q=70" alt="" className="absolute inset-0 h-full w-full object-cover opacity-30" />
        <div className="absolute inset-0 bg-gradient-to-br from-page via-page/80 to-sky-950/40" />
        <div className="relative z-10 flex flex-col justify-between p-12">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-md bg-gradient-to-br from-sky-500 to-cyan-400"><Activity className="size-5 text-white" /></div>
            <span className="font-heading text-xl font-extrabold tracking-tight">DataSentience</span>
          </div>
          <div className="max-w-md space-y-6">
            <h1 className="font-heading text-4xl font-bold leading-tight tracking-tight">See problems early. Explain them. Fix them with a human in the loop.</h1>
            <ul className="space-y-3 text-sm text-slate-300">
              <li className="flex gap-3"><Cpu className="size-4 text-cyan-400" /> Live health scores across every facility</li>
              <li className="flex gap-3"><Siren className="size-4 text-rose-400" /> Alerts grouped into incidents with ranked root causes</li>
              <li className="flex gap-3"><ShieldCheck className="size-4 text-emerald-400" /> Approvals before any work order or vendor email</li>
            </ul>
          </div>
          <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-slate-500">Phase 1 · synthetic demo telemetry</div>
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center p-6">{children}</div>
    </div>
  );
}

export const SignInPage = () => <Frame><SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" withSignUp /></Frame>;
export const SignUpPage = () => <Frame><SignUp routing="path" path="/sign-up" signInUrl="/sign-in" /></Frame>;

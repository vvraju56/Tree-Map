import BackgroundBlobs from './BackgroundBlobs';
import Sidebar from './Sidebar';
import Topbar from './Topbar';

export default function AppShell({ children, title, subtitle, actions, fullWidth = false }) {
  return (
    <div className="min-h-screen relative flex flex-col">
      <BackgroundBlobs />
      <Sidebar />
      <div className="relative z-10 lg:pl-[17rem] flex flex-col min-h-screen flex-1">
        <Topbar title={title} subtitle={subtitle} />
        <main className={`flex-1 p-4 sm:p-6 lg:p-8 ${fullWidth ? '' : 'max-w-[1500px] w-full mx-auto'}`}>
          {actions && <div className="mb-6 flex flex-wrap items-center gap-3">{actions}</div>}
          {children}
        </main>
      </div>
    </div>
  );
}

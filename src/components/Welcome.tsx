import { ArrowRight, CircleHelp, Download, FolderUp, LockKeyhole, Moon, Redo2, Sun, Undo2, UserPlus, Waypoints } from 'lucide-react';
import { useStore } from '../store';
import { exitSample, loadSample, pickBackupFile } from '../lib/actions';
import robert from '../assets/morgans/robert.webp';
import maya from '../assets/morgans/maya.webp';
import leo from '../assets/morgans/leo.webp';
import { Modal } from './Modal';
import { NamingMenu } from './TopBar';
import './welcome.css';

export function Guide() {
  const { closeDialog, openDialog } = useStore.getState();
  return (
    <Modal title="How Kindred works" onClose={closeDialog} width={490}>
      <div className="guide">
        <section>
          <UserPlus />
          <div>
            <h3>Start with a name</h3>
            <p>Add yourself first. You can fill in photos, dates and stories later, or import a Kindred backup (.json) or GEDCOM file (.ged).</p>
          </div>
        </section>
        <section>
          <Waypoints />
          <div>
            <h3>Connect your family</h3>
            <p>Select a person and choose Add relative. Kindred works out how everyone is related to you, in English or Gujarati.</p>
          </div>
        </section>
        <section>
          <Download />
          <div>
            <h3>Keep a copy</h3>
            <p>Kindred saves your tree in this browser. Choose Export backup in the ••• menu before clearing browser data or moving to another device.</p>
          </div>
        </section>
        <footer className="modal-foot">
          <button type="button" className="btn" onClick={() => { closeDialog(); pickBackupFile(); }}><FolderUp size={17} /> Import tree</button>
          <button type="button" className="btn btn-primary" onClick={() => openDialog({ type: 'first' })}>Add yourself <ArrowRight size={16} /></button>
        </footer>
      </div>
    </Modal>
  );
}

export function Welcome() {
  const dark = useStore((s) => s.theme === 'dark');
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const preview = useStore((s) => Boolean(s.sampleReturn));
  const { openDialog, toggleTheme, undo, redo } = useStore.getState();

  return (
    <div className="welcome">
      <div className="welcome-page">
        <div className="meadow" aria-hidden="true" />
        <header className="welcome-header">
          <div className="wordmark"><img src="/favicon.svg" alt="" />Kindred</div>
          <div className="welcome-tools">
            {canUndo && <button type="button" onClick={undo} aria-label="Undo" data-tip="Undo"><Undo2 size={18} /></button>}
            {canRedo && <button type="button" onClick={redo} aria-label="Redo" data-tip="Redo"><Redo2 size={18} /></button>}
            {!preview && (
              <button type="button" className="guide-btn" onClick={() => openDialog({ type: 'guide' })} aria-label="How it works">
                <CircleHelp size={18} /><span>How it works</span>
              </button>
            )}
            <span className="welcome-rule" />
            <NamingMenu showLabel />
            <button type="button" className="theme-btn" onClick={toggleTheme} aria-label={dark ? 'Use light theme' : 'Use dark theme'}>
              {dark ? <Sun size={19} /> : <Moon size={19} />}
            </button>
          </div>
        </header>
        <main className="welcome-intro">
          <h1>Start your<br /><em>family tree<span>.</span></em></h1>
          {preview ? (
            <>
              <p>The sample is empty. Undo to bring someone back or exit the sample to return to your own tree.</p>
              <button type="button" className="btn btn-primary" onClick={exitSample}>Exit sample</button>
            </>
          ) : (
            <>
              <p>Bring generations together with the names, photos, and stories of your family.</p>
              <div className="welcome-actions">
                <button type="button" className="btn btn-primary" onClick={() => openDialog({ type: 'first' })}>
                  <UserPlus /> Add yourself
                </button>
                <button type="button" className="btn welcome-import" onClick={pickBackupFile} data-tip="Kindred backup (.json) or GEDCOM (.ged)">
                  <FolderUp /> Import tree
                </button>
              </div>
              <button type="button" className="sample-link" onClick={loadSample} data-tip="Try the tools without saving a tree">
                <span className="sample-faces" aria-hidden="true">
                  {[robert, maya, leo].map((photo, i) => <img key={i} src={photo} alt="" />)}
                </span>
                Explore a sample family <ArrowRight size={17} />
              </button>
              <div className="welcome-privacy">
                <LockKeyhole size={15} /> Private to this browser. No account needed.
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

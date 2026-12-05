import { eligibleHire } from './lib/newSearch'
import { isGhostReviewDue } from './lib/applicationFlow'
import { lazy, Suspense, useState, useEffect, useRef } from 'react'
import { useApp } from './contexts/AppContext'
import { TabBar, Toast, Confetti } from './components/UI'
import Splash from './screens/Splash'
import Home from './screens/Home'
import LanguageSelector from './components/LanguageSelector'
import { useTranslation } from 'react-i18next'

const Onboarding = lazy(() => import('./screens/Onboarding'))
const AddCandidatura = lazy(() => import('./screens/AddCandidatura'))
const DetailView = lazy(() => import('./screens/DetailView'))
const Stats = lazy(() => import('./screens/Stats'))
const Profile = lazy(() => import('./screens/Profile'))
const Calendar = lazy(() => import('./screens/Calendar'))

const SUPPORT_OPEN_DAYS_KEY = 'lfs_support_open_days'
const SUPPORT_LAST_SHOWN_KEY = 'lfs_support_shown_at'
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000

function registerOpenAndShouldAskForSupport(now = new Date()) {
  const today = now.toISOString().slice(0, 10)
  const oldestAllowed = new Date(now)
  oldestAllowed.setUTCDate(oldestAllowed.getUTCDate() - 6)
  const cutoff = oldestAllowed.toISOString().slice(0, 10)

  let savedDays = []
  try {
    const parsed = JSON.parse(localStorage.getItem(SUPPORT_OPEN_DAYS_KEY) || '[]')
    if (Array.isArray(parsed)) savedDays = parsed.filter(day => typeof day === 'string')
  } catch {}

  const recentDays = [...new Set([...savedDays.filter(day => day >= cutoff), today])].sort()
  localStorage.setItem(SUPPORT_OPEN_DAYS_KEY, JSON.stringify(recentDays))

  const lastShown = localStorage.getItem(SUPPORT_LAST_SHOWN_KEY)
  const shownRecently = lastShown && now - new Date(lastShown) < THIRTY_DAYS_MS
  return recentDays.length >= 2 && !shownRecently
}

export default function App() {
  const { candidature, updateCandidatura, updateProfile, profile, loading: dataLoading, loadError, toast, confetti, unreadCount, newBadgeCount, migrationNotice, dismissMigrationNotice } = useApp()
  const { t, i18n } = useTranslation()
  
  const [showSplash, setShowSplash] = useState(true)
  const [linguaScelta, setLinguaScelta] = useState(!!localStorage.getItem('lfs_lang'))
  const [tab, setTab] = useState('home')
  const [view, setView] = useState(null)
  const [homeScrollPos, setHomeScrollPos] = useState(0)
  const [scrollToTopTrigger, setScrollToTopTrigger] = useState(0)
  const [showReviewPopup, setShowReviewPopup] = useState(false)
  const [showSupportPopup, setShowSupportPopup] = useState(false)
  const [showExitConfirm, setShowExitConfirm] = useState(false)
  const [ghostReview, setGhostReview] = useState(null)
  const [ghostReviewDismissed, setGhostReviewDismissed] = useState(false)
  const exitApproved = useRef(false)
  const handledNotificationLink = useRef(false)

  // Deep-link from an operating-system notification directly to the
  // application and its interview-feedback dialog.
  useEffect(() => {
    if (dataLoading || loadError || !linguaScelta || handledNotificationLink.current) return
    const params = new URLSearchParams(window.location.search)
    if (params.get('notification') !== 'interview-review') return
    const candidaturaId = params.get('candidaturaId')
    const interviewId = params.get('interviewId')
    const candidate = candidature.find(item => item.id === candidaturaId)
    if (!candidate || !interviewId) return
    handledNotificationLink.current = true
    setTab('home')
    setView({ type: 'detail', data: candidate, reviewInterviewId: interviewId })
    window.history.replaceState({}, '', window.location.pathname)
  }, [dataLoading, loadError, linguaScelta, candidature])

  const [newSearch, setNewSearch] = useState(null)
  const searchChecked = useRef(false)
  useEffect(() => {
    if(dataLoading || loadError || searchChecked.current) return
    searchChecked.current=true
    setNewSearch(eligibleHire(candidature,profile) || null)
  },[dataLoading,loadError,candidature,profile])
  const dismissNewSearch = async (openSettings=false) => {
    try {
      await updateProfile({new_search_asked:[...(profile?.new_search_asked || []),`${newSearch.id}:${newSearch.at}`]})
      setNewSearch(null)
      if(openSettings)setTab('profile')
    } catch {}
  }
  useEffect(() => {
    if (dataLoading || loadError || !linguaScelta || ghostReview || ghostReviewDismissed) return
    const candidate = candidature.find(c => isGhostReviewDue(c))
    if (candidate) setGhostReview(candidate)
  }, [dataLoading, loadError, linguaScelta, candidature, ghostReview, ghostReviewDismissed])

  const answerGhostReview = async receivedReply => {
    if (!ghostReview) return
    const candidate = ghostReview
    try {
      await updateCandidatura(candidate.id, {
        ghosted_reviewed_for: candidate.data_invio,
        ghosted_reviewed_at: new Date().toISOString(),
        ha_ricevuto_risposta: receivedReply,
        ...(receivedReply ? {} : { stato: 'GHOSTED' }),
      })
      setGhostReview(null)
    } catch {}
  }

  const loading = dataLoading

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      // Se una nuova versione del Service Worker prende il controllo,
      // ricarica l'app una sola volta per usare i nuovi asset pubblicati.
      const handleControllerChange = () => window.location.reload()
      navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange)

      navigator.serviceWorker.register('/sw.js')
        .then(registration => registration.update())
        .catch(() => {})
    }

    // Prepara silenziosamente le schermate durante lo splash:
    // i cambi di sezione restano immediati, senza loader visibili.
    Promise.all([
      import('./screens/Onboarding'),
      import('./screens/AddCandidatura'),
      import('./screens/DetailView'),
      import('./screens/Stats'),
      import('./screens/Profile'),
      import('./screens/Calendar'),
    ]).catch(() => {})
  }, [])

  // Intercetta il tasto Indietro solo nelle schermate principali.
  useEffect(() => {
    const mainScreenReady = !showSplash && !loading && linguaScelta && !view
    if (!mainScreenReady) return

    exitApproved.current = false
    window.history.pushState({ lfsMainScreen: true }, '', window.location.href)
    const handlePopState = () => {
      if (exitApproved.current) return
      setShowExitConfirm(true)
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [showSplash, loading, linguaScelta, view])

  useEffect(() => {
    const now = new Date()
    if (registerOpenAndShouldAskForSupport(now)) {
      const timeout = setTimeout(() => {
        localStorage.setItem(SUPPORT_LAST_SHOWN_KEY, new Date().toISOString())
        setShowSupportPopup(true)
      }, 8000)
      return () => clearTimeout(timeout)
    }

    const firstUse = localStorage.getItem('lfs_first_use_at')
    if (!firstUse) {
      localStorage.setItem('lfs_first_use_at', now.toISOString())
      return
    }
    const daysSinceFirstUse = Math.floor((now - new Date(firstUse)) / 86400000)
    if (daysSinceFirstUse < 3) return
    const lastShown = localStorage.getItem('lfs_review_shown_local')
    if (lastShown && Math.floor((now - new Date(lastShown)) / 86400000) < 30) return
    const timeout = setTimeout(() => setShowReviewPopup(true), 3000)
    return () => clearTimeout(timeout)
  }, [])

  if (loadError) return <div className="screen items-center justify-center p-6 text-center gap-4"><h1 className="text-xl font-bold">{i18n.language==='en'?'Cannot access saved data':'Impossibile accedere ai dati salvati'}</h1><p>{i18n.language==='en'?'No changes were made. Check storage availability and try again.':'Nessuna modifica applicata. Controlla lo spazio disponibile e riprova.'}</p><button className="btn-primary" onClick={()=>window.location.reload()}>{i18n.language==='en'?'Try again':'Riprova'}</button></div>
  if (showSplash || loading) return <Splash onDone={() => setShowSplash(false)} />
  if (!linguaScelta) return <LanguageSelector onSelect={() => setLinguaScelta(true)} />
  const hasSeenOnboarding = !!localStorage.getItem('lfs_onboarding_done') || profile?.seen_onboarding === true
  if (!dataLoading && profile && !hasSeenOnboarding) return (
    <Suspense fallback={null}>
      <Onboarding onDone={() => localStorage.setItem('lfs_onboarding_done', '1')} />
    </Suspense>
  )

  if (view?.type === 'detail') return <Suspense fallback={null}><DetailView key={view.data.id} candidatura={view.data} celebrateOnOpen={view.celebrate} reviewInterviewId={view.reviewInterviewId} onBack={() => setView(null)} restoreScroll={true} /><Toast toast={toast} /></Suspense>
  if (view?.type === 'add') return <Suspense fallback={null}><AddCandidatura onBack={() => setView(null)} onDone={row => setView(row?.stato==='Assunta'?{type:'detail',data:row,celebrate:true}:null)} /></Suspense>

  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 overflow-hidden flex flex-col animate-fade-in">
        {tab === 'home' && <Home onAdd={() => setView({ type: 'add' })} onDetail={(c, celebrate=false, reviewInterviewId=null) => setView({ type: 'detail', data: c, celebrate, reviewInterviewId })} scrollPos={homeScrollPos} onScrollChange={setHomeScrollPos} scrollToTop={scrollToTopTrigger} />}
        <Suspense fallback={null}>
          {tab === 'calendar' && <Calendar onDetail={(c, celebrate=false) => setView({ type: 'detail', data: c, celebrate })} />}
          {tab === 'stats' && <Stats onOpenCandidatura={(cand) => setView({ type: 'detail', data: cand })} />}
          {tab === 'profile' && <Profile />}
        </Suspense>
      </div>
      <TabBar active={tab} onChange={(t) => t === 'add' ? setView({ type: 'add' }) : setTab(t)} unread={unreadCount} badgeUnread={newBadgeCount} />
      {showExitConfirm && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/75 px-5" role="dialog" aria-modal="true" aria-labelledby="exit-confirm-title">
          <div className="card w-full max-w-sm p-6 text-center">
            <div className="mb-3 text-4xl">👋</div>
            <h2 id="exit-confirm-title" className="mb-2 text-lg font-bold text-txt">{i18n.language === 'en' ? 'Leave the app?' : 'Vuoi uscire dall’app?'}</h2>
            <p className="mb-5 text-sm text-muted">{i18n.language === 'en' ? 'Are you sure you want to close Le Faremo Sapere?' : 'Sei sicura di voler chiudere Le Faremo Sapere?'}</p>
            <div className="flex gap-3">
              <button className="flex-1 rounded-xl py-3 text-sm text-muted" onClick={() => {
                setShowExitConfirm(false)
                window.history.pushState({ lfsMainScreen: true }, '', window.location.href)
              }}>{i18n.language === 'en' ? 'Stay' : 'Resta'}</button>
              <button className="btn-primary flex-1 py-3" onClick={() => {
                setShowExitConfirm(false)
                exitApproved.current = true
                window.history.back()
              }}>{i18n.language === 'en' ? 'Exit' : 'Esci'}</button>
            </div>
          </div>
        </div>
      )}
      <Toast toast={toast} />
      <Confetti active={confetti} />
      {ghostReview && !migrationNotice && <GhostedReviewPrompt candidate={ghostReview} en={i18n.language==='en'} onAnswer={answerGhostReview} onDismiss={() => { setGhostReviewDismissed(true); setGhostReview(null) }} />}
      {migrationNotice && (
        <MigrationNotice
          notice={migrationNotice}
          isIt={i18n.language !== 'en'}
          onClose={dismissMigrationNotice}
        />
      )}
      {newSearch && !migrationNotice && <NewSearchPrompt en={i18n.language==='en'} onClose={() => dismissNewSearch()} onSettings={() => dismissNewSearch(true)} />}
      {showSupportPopup && !newSearch && !migrationNotice && (
        <SupportPopup
          isIt={i18n.language !== 'en'}
          onClose={() => setShowSupportPopup(false)}
        />
      )}
      {showReviewPopup && !newSearch && !showSupportPopup && !migrationNotice && (
        <ReviewPopup
          profile={profile} 
          t={t} 
          onClose={() => {
  localStorage.setItem('lfs_review_shown_local', new Date().toISOString())
  setShowReviewPopup(false)
}}
        />
      )}
    </div>
  )
}

function SupportPopup({ isIt, onClose }) {
  return (
    <div className="fixed inset-0 z-[9999] flex items-end justify-center bg-black/80 px-4 pb-6" onClick={onClose}>
      <div className="w-full max-w-sm rounded-3xl border border-purple-500/30 bg-gray-900 p-6 text-center" onClick={event => event.stopPropagation()}>
        <div className="mb-3 text-5xl">💜</div>
        <h2 className="mb-2 text-xl font-bold text-white">
          {isIt ? 'Le faremo sapere ti sta aiutando?' : 'Is Le faremo sapere helping you?'}
        </h2>
        <p className="mb-5 text-sm leading-relaxed text-gray-400">
          {isIt
            ? 'L’app è gratuita e senza pubblicità. Se ti va, puoi sostenere il progetto anche con solo 1 €.'
            : 'The app is free and ad-free. If you like it, you can support the project with as little as €1.'}
        </p>
        <a
          href="https://ko-fi.com/lefaremosapere"
          target="_blank"
          rel="noopener noreferrer"
          onClick={onClose}
          className="btn-primary mb-2 block w-full py-3"
        >
          {isIt ? 'Sostieni con 1 €' : 'Support with €1'}
        </a>
        <button onClick={onClose} className="w-full py-3 text-sm text-gray-400">
          {isIt ? 'Non ora' : 'Not now'}
        </button>
      </div>
    </div>
  )
}

function MigrationNotice({ notice, isIt, onClose }) {
  const success = notice.type === 'success'
  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 px-5">
      <div className="card w-full max-w-sm text-center p-6">
        <div className="text-5xl mb-3">{success ? '✅' : '⚠️'}</div>
        <h2 className="text-xl font-bold text-txt mb-2">
          {success
            ? (isIt ? 'Dati recuperati' : 'Data recovered')
            : (isIt ? 'Recupero non completato' : 'Recovery not completed')}
        </h2>
        <p className="text-sm text-muted leading-relaxed mb-5">
          {success
            ? (isIt
                ? `Abbiamo copiato sul telefono ${notice.importedCount} candidature e ${notice.checklistCount} elementi delle checklist. Da ora restano disponibili solo sul dispositivo.`
                : `We copied ${notice.importedCount} applications and ${notice.checklistCount} checklist items to this device. They are now stored locally.`)
            : (isIt
                ? 'La vecchia sessione non è più valida. Puoi recuperare i dati manualmente dalla sezione Profilo.'
                : 'The old session is no longer valid. You can recover your data manually from Profile.')}
        </p>
        <button onClick={onClose} className="btn-primary w-full">
          {isIt ? 'Ho capito' : 'Got it'}
        </button>
      </div>
    </div>
  )
}

function ReviewPopup({ profile, onClose, t }) {
  const [step, setStep] = useState(0)
  const [rating, setRating] = useState(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const stars = [1, 2, 3, 4, 5]

  const handleSubmit = async () => {
    if (!rating) return
    setSending(true)
    try {
      await fetch('https://formspree.io/f/xpqydppa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tipo: 'recensione_5gg',
          stelle: rating,
          testo: text
        })
      })
    } catch(e) {}
    setSending(false)
    setStep(1)
    setTimeout(onClose, 2500)
  }

  return (
    <div className="fixed inset-0 z-[9999] flex items-end justify-center px-4 pb-6 bg-black/80" onClick={onClose}>
      <div className="w-full max-w-sm rounded-3xl p-6 bg-gray-900 border border-purple-500/30" onClick={e => e.stopPropagation()}>
        {step === 0 ? (
          <div className="space-y-5 text-center">
            <div className="text-4xl">👻</div>
            <h2 className="text-lg font-bold text-white">{t('rating.domanda')}, {profile?.nome || 'Ospite'}?</h2>
            <p className="text-xs text-gray-400">{t('rating.sottotitolo')}</p>
            <div className="flex justify-center gap-2">
              {stars.map(s => (
                <button key={s} onClick={() => setRating(s)} className="text-3xl">
                  {s <= (rating || 0) ? '⭐' : '☆'}
                </button>
              ))}
            </div>
            {rating && <textarea className="input-field w-full text-sm" rows={2} value={text} onChange={e => setText(e.target.value)} placeholder="..." />}
            <div className="flex gap-3">
              <button onClick={onClose} className="flex-1 py-3 text-gray-400">Dopo</button>
              <button onClick={handleSubmit} disabled={!rating || sending} className="flex-1 py-3 btn-primary rounded-xl">
                {sending ? '...' : t('rating.invia')}
              </button>
            </div>
          </div>
        ) : (
          <div className="p-8 text-center space-y-3">
            <div className="text-5xl">💜</div>
            <h3 className="text-lg font-bold text-white">{t('rating.grazie')}</h3>
          </div>
        )}
      </div>
    </div>
  )
}

function NewSearchPrompt({en,onClose,onSettings}) {
  const ref=useRef(null)
  useEffect(()=>{const dialog=ref.current;dialog.showModal();return ()=>dialog.close()},[])
  return <dialog ref={ref} onCancel={e=>{e.preventDefault();onClose()}} className="bg-card text-txt rounded-2xl border border-border p-6 w-[90%] max-w-sm backdrop:bg-black/70">
    <h2 className="text-xl font-bold mb-3">{en?'Looking for new opportunities?':'Cerchi nuove opportunità?'}</h2>
    <p className="text-sm text-muted mb-5">{en?'It has been at least a month since you recorded a new job. You can start fresh by resetting your applications in Settings.':'È passato almeno un mese da quando hai segnato di aver trovato lavoro. Vuoi ripartire da zero e resettare le candidature?'}</p>
    <button className="btn-primary w-full mb-3" onClick={onSettings}>{en?'Go to reset options':'Vai alle opzioni di reset'}</button>
    <button className="w-full min-h-[44px] text-muted" onClick={onClose}>{en?'No, keep my data':'No, mantieni i miei dati'}</button>
  </dialog>
}


function GhostedReviewPrompt({ candidate, en, onAnswer, onDismiss }) {
  return (
    <div className="fixed inset-0 z-[10001] flex items-center justify-center bg-black/80 px-5" role="dialog" aria-modal="true" aria-labelledby="ghost-review-title">
      <div className="card w-full max-w-sm p-6 text-center">
        <div className="mb-3 text-5xl">👻</div>
        <h2 id="ghost-review-title" className="mb-2 text-lg font-bold text-txt">
          {en ? 'Any news from this company?' : 'Hai ricevuto notizie da questa azienda?'}
        </h2>
        <p className="mb-2 text-sm font-semibold text-txt">{candidate.azienda} · {candidate.ruolo}</p>
        <p className="mb-5 text-sm text-muted">
          {en
            ? 'It has been two months since you sent this application. Have you received a reply or an update?'
            : 'Sono passati due mesi dall’invio della candidatura. Hai ricevuto una risposta o un aggiornamento?'}
        </p>
        <div className="flex flex-col gap-2">
          <button className="btn-primary w-full py-3" onClick={() => onAnswer(true)}>
            {en ? 'Yes, I received a reply' : 'Sì, ho ricevuto una risposta'}
          </button>
          <button className="w-full rounded-xl border border-border py-3 text-sm font-semibold text-txt" onClick={() => onAnswer(false)}>
            {en ? 'No, mark as Ghosted' : 'No, segnala come Ghosted'}
          </button>
          <button className="w-full min-h-[44px] py-2 text-sm text-muted" onClick={onDismiss}>
            {en ? 'Not now' : 'Non voglio farlo adesso'}
          </button>
        </div>
      </div>
    </div>
  )
}

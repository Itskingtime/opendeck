import { useUiStore } from '../store/uiStore'
import { DotWave } from './DotWave'
import { Chevron, Eyebrow, Rule } from './ui'

/** An empty chat (OD §4.6): what OpenDeck is, the dotted wave, and two ways to go on. */
export function StartScreen() {
  const showModels = useUiStore((s) => s.showModels)
  const openSettings = useUiStore((s) => s.openSettings)
  return (
    <div data-testid="start-screen" className="mx-auto w-full max-w-[860px] px-10 pt-14">
      <Eyebrow>OpenDeck</Eyebrow>
      <h1 className="mb-[18px] mt-2 text-[48px] font-medium leading-[52px] tracking-[-0.01em]">
        Every AI model.<br />One app.
      </h1>
      <Rule />
      <DotWave height={200} />
      <Rule />
      <p className="mb-5 mt-[18px] max-w-[560px] text-base leading-7">
        <span className="label-box">Ask anything, with any model on OpenRouter. Each reply shows what it cost and how fast it came.</span>
      </p>
      <div className="flex items-center gap-2.5">
        <button type="button" data-testid="start-browse-models" onClick={showModels} className="btn-primary">
          Browse models <Chevron />
        </button>
        <button type="button" data-testid="start-settings" onClick={() => openSettings()} className="btn">
          Settings
        </button>
      </div>
    </div>
  )
}

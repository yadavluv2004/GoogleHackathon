import { Button } from 'antd'
import { GithubOutlined, BulbOutlined } from '@ant-design/icons'

export const source = 'https://github.com/yadavluv2004/GoogleHackathon/tree/harshit'
export const team = 'Team Megatron'
export const event = 'Build with Google Gemini'

export function Brand() {
  return <span className="brand"><img width="36" height="36" src="/pahunch.svg" alt="" /><span>Pahunch</span></span>
}

export function ThemeButton() {
  const dark = document.documentElement.dataset.theme === 'dark'
  return <Button className="theme-button" icon={<BulbOutlined />} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
    onClick={() => window.dispatchEvent(new Event('pahunch-theme'))}>{dark ? 'Light' : 'Dark'}</Button>
}

export function SourceLink() {
  return <a className="source-link" href={source} target="_blank" rel="noreferrer"><GithubOutlined /> GitHub</a>
}

export function ProjectFooter() {
  return <footer className="project-footer"><strong>Pahunch · {team}</strong>
    <span>{event} · Hosted on Google Cloud</span>
    <nav aria-label="Contributors"><a href="https://github.com/harshityadav95"><GithubOutlined /> Harshit Yadav</a>
      <a href="https://github.com/yadavluv2004"><GithubOutlined /> Luv Yadav</a></nav><SourceLink />
  </footer>
}

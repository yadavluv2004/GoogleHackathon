import { GithubOutlined } from '@ant-design/icons'

export const source = 'https://github.com/yadavluv2004/GoogleHackathon/tree/harshit'
export const team = 'Team Megatron'
export const event = 'Build with Google Gemini'
export function SourceLink() {
  return <a className="source-link" href={source} target="_blank" rel="noreferrer"><GithubOutlined /> GitHub</a>
}
export function ProjectFooter() {
  return <footer className="project-footer"><strong>BoloKaro · {team}</strong><span>{event} · New Delhi demo</span><SourceLink /></footer>
}

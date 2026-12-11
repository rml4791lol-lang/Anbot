// The name a Bot signs a group reply with, taken off the front of the text: "Ada: …"
// reads as the member's own words. Shared by the group chat engine and by the resume
// path that matches a reply against what a member already posted.
import { escapeRegExp } from '../host/text.js'

export const stripOwnName = (name, text) => text.replace(new RegExp(`^\\s*\\**${escapeRegExp(name)}\\**\\s*[:：]\\s*`), '').trim()

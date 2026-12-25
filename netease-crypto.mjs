import { constants, createCipheriv, createHash, publicEncrypt, randomBytes } from 'node:crypto'

const presetKey = '0CoJUm6Qyw8W8jud'
const iv = '0102030405060708'
const base62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const publicKey = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB
-----END PUBLIC KEY-----`

const md5 = (text) => createHash('md5').update(text, 'utf8').digest('hex')

function aes(text, key) {
  const cipher = createCipheriv('aes-128-cbc', key, iv)
  return Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]).toString('base64')
}

export function eapiParams(path, payload) {
  const json = JSON.stringify(payload)
  const digest = md5(`nobody${path}use${json}md5forencrypt`)
  const cipher = createCipheriv('aes-128-ecb', 'e82ckenh8dichen8', null)
  const plain = `${path}-36cd479b6b5-${json}-36cd479b6b5-${digest}`
  return Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]).toString('hex')
}

export function weapiParams(payload) {
  const secret = Array.from(randomBytes(16), (byte) => base62[byte % 62]).join('')
  const params = aes(aes(JSON.stringify(payload), presetKey), secret)
  const reversed = Buffer.from(secret.split('').reverse().join(''))
  const encSecKey = publicEncrypt(
    { key: publicKey, padding: constants.RSA_NO_PADDING },
    Buffer.concat([Buffer.alloc(128 - reversed.length), reversed]),
  ).toString('hex')
  return { params, encSecKey }
}

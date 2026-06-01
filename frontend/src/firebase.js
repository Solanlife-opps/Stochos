import { initializeApp } from 'firebase/app'
import { getAuth, GoogleAuthProvider } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'

const firebaseConfig = {
  apiKey: "AIzaSyAlzeqhA_zGDNn6lmm_rwSERI4fRN0Q9c0",
  authDomain: "tradebot-signals.firebaseapp.com",
  projectId: "tradebot-signals",
  storageBucket: "tradebot-signals.firebasestorage.app",
  messagingSenderId: "368407831131",
  appId: "1:368407831131:web:39c01f6566e4186516157e",
}

const app = initializeApp(firebaseConfig)
export const auth = getAuth(app)
export const googleProvider = new GoogleAuthProvider()
export const db = getFirestore(app)

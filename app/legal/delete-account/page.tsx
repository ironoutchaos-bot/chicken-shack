import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: "Delete Your Account | B'LURU Fresh",
  description: "Request deletion of your Bluru Fresh account and associated personal data.",
  alternates: { canonical: 'https://www.blurufresh.com/legal/delete-account' },
}

const requestEmail = 'admin@blurufresh.com'
const requestLink = `mailto:${requestEmail}?subject=${encodeURIComponent('Bluru Fresh account deletion request')}&body=${encodeURIComponent('I would like to delete my Bluru Fresh account and associated personal data.\n\nRegistered mobile number: \nName: ')}`

export default function DeleteAccountPage() {
  return (
    <article style={{ color: '#1a1109', lineHeight: 1.65 }}>
      <h1 style={{ fontSize: 'clamp(1.8rem, 5vw, 2.5rem)', fontWeight: 800, lineHeight: 1.15, marginBottom: '1rem' }}>
        Delete your Bluru Fresh account
      </h1>
      <p style={{ marginBottom: '1.5rem' }}>
        Bluru Fresh is operated by The Chicken Shack. You can request permanent deletion of your account and associated personal data from the Bluru Fresh app and website, even if you have uninstalled the app or cannot sign in.
      </p>

      <section style={{ marginBottom: '1.75rem' }} aria-labelledby="delete-in-app">
        <h2 id="delete-in-app" className="text-xl font-bold mb-3">Delete it in the app</h2>
        <ol className="list-decimal pl-5 space-y-2">
          <li>Update to the latest version of the Bluru Fresh app and sign in.</li>
          <li>Open <strong>You</strong>, then <strong>Delete account</strong>.</li>
          <li>Tap <strong>Delete my account</strong> and confirm. Your account is deleted straight away and this can&rsquo;t be undone.</li>
        </ol>
        <p className="mt-3">If an order is on its way or an online payment is not finished, wait until it is complete. Past orders and payments are kept for our accounts and tax, without your name, phone number or address.</p>
      </section>

      <section className="rounded-xl border border-amber-200 bg-amber-50 p-5 sm:p-6 mb-8" aria-labelledby="request-deletion">
        <h2 id="request-deletion" className="text-xl font-bold mb-3">Don&rsquo;t have the app? Request deletion by email</h2>
        <ol className="list-decimal pl-5 space-y-2 mb-5">
          <li>Email <a className="underline font-medium" href={requestLink}>{requestEmail}</a> using the subject “Bluru Fresh account deletion request”.</li>
          <li>Include your name and the mobile number registered to your Bluru Fresh account.</li>
          <li>Our support team will contact you to confirm account ownership and process your request. Never send your OTP, card details or banking credentials.</li>
        </ol>
        <a href={requestLink} className="inline-block rounded-lg bg-amber-800 px-5 py-3 font-semibold text-white hover:bg-amber-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800">
          Email deletion request
        </a>
        <p className="mt-3 text-sm text-stone-700">You can also reach our support team at <a href="tel:+917012488951" className="underline">+91 70124 88951</a>.</p>
      </section>

      <section className="mb-7" aria-labelledby="deleted-data">
        <h2 id="deleted-data" className="text-xl font-bold mb-2">What data is deleted</h2>
        <p>After verifying your request, we will remove your account and associated personal data, subject to the limited retention requirements below. This includes:</p>
        <ul className="list-disc pl-5 mt-2 space-y-1">
          <li>Your account profile, name, registered mobile number and login information.</li>
          <li>Saved delivery addresses and preferences.</li>
          <li>Account-linked order history, order notes, referral and wallet records that are no longer required.</li>
          <li>Other personal data associated with your account that we no longer need for the purposes described below.</li>
        </ul>
        <p className="mt-3">You will lose access to your account, saved addresses, account benefits and order history. Where applicable, we will also request deletion by service providers processing data on our behalf.</p>
      </section>

      <section className="mb-7" aria-labelledby="retained-data">
        <h2 id="retained-data" className="text-xl font-bold mb-2">Data we may retain</h2>
        <p>We retain only records needed to complete open orders and refunds, resolve disputes, prevent fraud, or comply with legal and accounting requirements. These may include order invoices, transaction references, refund records and related information.</p>
        <p className="mt-2">Where GST record retention rules apply, required accounting records may be kept for six years from the relevant annual return due date. Records involved in an ongoing investigation or dispute may need to be retained for longer as required by law. Other retained personal data is removed or anonymised once the purpose for retaining it ends.</p>
      </section>

      <section className="mb-7" aria-labelledby="processing-time">
        <h2 id="processing-time" className="text-xl font-bold mb-2">Processing time</h2>
        <p>We aim to process verified deletion requests within 30 days. Our team will let you know if more time is needed to complete an outstanding order or refund, verify the request, or comply with a legal obligation.</p>
      </section>

      <p className="border-t border-stone-200 pt-4 text-sm">
        For more information about how we handle your personal data, read our{' '}
        <Link href="/legal/privacy" className="font-medium text-amber-800 underline">Privacy Policy</Link>.
      </p>
    </article>
  )
}

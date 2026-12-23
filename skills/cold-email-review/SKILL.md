---
name: cold-email-review
description: Reviews a cold outbound email or a multi-step sequence the user pastes, against a plain checklist, and returns a rewrite. Checks for one clear ask, a specific first line, a plain subject, short length, no false urgency, no invented claims or made-up numbers, an honest reason for writing, and a clear way to opt out. Use when the user asks to review, critique, tighten or rewrite a cold email, an outbound sequence, a prospecting message or a follow-up, or asks "is this email any good" or "why is nobody replying". Works on text only. Sends nothing and uses no script. Compliance points are reminders to check with counsel, not legal advice.
---

# Cold email review

Review an outbound email the way a careful editor would. Say what works, what to change, and show a better version. Do not add facts the user did not give you.

## When to use this

- The user pastes an outbound email or a sequence and asks for feedback or a rewrite.
- The user asks why a message is not getting replies and shares the text.

If the user has not shared the text, ask for it. Also ask, if they have not said: who it goes to (role and kind of company), what they sell in one sentence, and the one thing they want the reader to do.

This skill has no script. There is nothing to run. A made-up sequence to practice on is in `sample/sequence.md` in this skill's folder.

## The checklist

Go through every item for every email in the sequence. Quote the exact words you are reacting to.

### 1. One ask

- There is exactly one thing the reader is asked to do.
- It is small and easy to answer: a yes or no question, or a short reply. Not a meeting link, a deck and a case study all at once.
- It is near the end and easy to find.

### 2. A specific first line

- The first line could only have been written to this reader or this kind of company.
- It does not open with the sender: no "My name is", no "I wanted to reach out", no "I hope this finds you well".
- Any detail about the reader is one the user actually has. If the draft says "I saw your recent post" and the user has not shown you the post, mark it as unverified.

### 3. A plain subject

- A few plain words that say what the email is about.
- No "Re:" or "Fwd:" on a first message. That pretends there was an earlier thread.
- No all capitals, no strings of punctuation, no bait.

### 4. Length

- Count the words in the body and state the count.
- It should read in one screen on a phone without scrolling much. If it is longer, say what to cut.
- Short sentences and short paragraphs. One idea each.
- No wall of features. One problem, one reason to believe, one ask.

### 5. No false urgency

- No made-up deadlines, "last chance", "only a few spots left" or "closing your file" unless the user confirms it is true.
- Follow-ups add something new. They do not just "bump" or "circle back", and they do not guilt the reader for not replying.

### 6. No invented claims or numbers

- Every number, customer name, result and comparison must be one the user can back up. List each claim you find.
- If you cannot tell whether a claim is true, do not keep it and do not polish it. Put it in "could not verify" and ask.
- Never add a statistic, a customer name, a result or a quote of your own to make the email stronger. If the rewrite needs proof, leave a marked gap such as `[one result you can show]`.
- No "we work with companies like yours" unless the user says which and may name them.

### 7. Honest and clear about who is writing

- The sender, their company and why they are writing are clear.
- The email does not pretend to be a reply, a referral or a personal note when it is not.
- The tone is one person writing to another. No flattery that is not specific.

### 8. A clear way to opt out

- There is a plain way to say "no thanks" or stop further emails, and it is easy to see.
- A sequence stops when someone opts out or replies.

### 9. Compliance reminders

You are not a lawyer and this is not legal advice. Raise these as things to check with the user's counsel. Do not rule on them.

- Rules for commercial email differ by country and region. Which ones apply depends on where the readers are.
- Common requirements include honest sender and subject lines, a working way to opt out that is honored quickly, and in many places a physical postal address.
- Some regions require a lawful basis or prior consent before emailing a person at all.
- Where the contact data came from matters, and so does whether the reader could expect this email.

Say: "Check these with your counsel before sending. I can point out what to ask about. I cannot tell you that this email is compliant."

## Output format

Use these four headings, in this order.

### What works

Two to four points. Be specific and quote the draft. If little works, say so kindly and briefly.

### What to change

A numbered list, most important first. For each: the checklist item, the words in question, and what to do instead. Include the word count.

### Rewritten version

The full rewrite, ready to copy. For a sequence, rewrite each step and keep the same number of steps unless the user asks otherwise.

- Keep the user's facts and their voice.
- Add no claim, number, name or detail the user did not give you.
- Use marked gaps in square brackets where a fact is needed and you do not have it.
- Keep the opt out line.

### What I could not verify

A list of every claim, number, name and personal detail in the draft that you have no way to confirm, each with a question for the user. Add the compliance reminders here. If there is nothing, say "Nothing to flag", and still note that you did not check deliverability or compliance.

## Never

- Never send the email, schedule it, or load it into any sending tool. This skill only reviews text.
- Never upload the draft or the recipient list anywhere.
- Never invent a number, a result, a customer, a mutual connection or a detail about the reader.
- Never promise a reply rate or say a rewrite "will" perform better. You cannot know that.
- Never write fake urgency, a fake reply thread, or a subject line built to mislead.
- Never help hide who the sender is or get around an opt out.
- Never give a legal opinion. Say what to ask counsel.
- Say plainly what was not checked: whether the claims are true, whether the email will reach the inbox, whether the list was gathered properly, and whether the email meets the law where the readers are.

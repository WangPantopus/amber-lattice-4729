# Business coverage: the steps that are yours

December 8, 2026. You approved five things that day ([NEXT_STEPS](../../../NEXT_STEPS.md)). This is what each one needs from you, in the order that works. Prices and terms were read on official pages on December 8; nothing was bought, signed or logged in to.

## 1. Storage, so any of it reaches people

Do these in order. The build publishes only from `master`, and `master`'s copy is older than every registry, so step 1 comes first.

1. Check staging, then promote `dev` to `master`.

2. Make the private bucket (new buckets are private and encrypted by default). If the name is taken, pick another and use it everywhere below.

   ```bash
   aws s3api create-bucket --bucket pantopus-business-catalog --region us-west-2 --create-bucket-configuration LocationConstraint=us-west-2
   ```

3. Make the key the monthly build writes with. It needs to list the bucket as well as write to it: without that, the first build reads "no file yet" as "not allowed" and stops.

   ```bash
   aws iam create-user --user-name pantopus-business-catalog-build
   ```

   ```bash
   aws iam put-user-policy --user-name pantopus-business-catalog-build --policy-name write --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"s3:ListBucket","Resource":"arn:aws:s3:::pantopus-business-catalog"},{"Effect":"Allow","Action":["s3:GetObject","s3:PutObject","s3:AbortMultipartUpload"],"Resource":"arn:aws:s3:::pantopus-business-catalog/*"}]}'
   ```

   Create its access key in the AWS console, then give it to GitHub. Each of the first two commands asks you to paste a value.

   ```bash
   gh secret set BUSINESS_CATALOG_AWS_ACCESS_KEY_ID -R WangPantopus/amber-lattice-4729
   ```

   ```bash
   gh secret set BUSINESS_CATALOG_AWS_SECRET_ACCESS_KEY -R WangPantopus/amber-lattice-4729
   ```

   ```bash
   gh variable set BUSINESS_CATALOG_BUCKET -R WangPantopus/amber-lattice-4729 --body pantopus-business-catalog
   ```

4. Make a second key for the API servers that can only read `search/*`, and add it to each server's settings file with the bucket's name: `BUSINESS_CATALOG_BUCKET`, `BUSINESS_CATALOG_AWS_ACCESS_KEY_ID` and `BUSINESS_CATALOG_AWS_SECRET_ACCESS_KEY`. (The same names as GitHub's, with the read-only values.)

   ```bash
   aws iam create-user --user-name pantopus-business-catalog-read
   ```

   ```bash
   aws iam put-user-policy --user-name pantopus-business-catalog-read --policy-name read --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"s3:GetObject","Resource":"arn:aws:s3:::pantopus-business-catalog/search/*"}]}'
   ```

5. Add an 80 GB encrypted gp3 volume in the API server's own availability zone and attach it (about $6.40 a month). On the server, `lsblk -f` shows the new 80 GB disk with nothing on it. Put that disk's name in the first command: **formatting erases it, so be sure.**

   ```bash
   sudo mkfs.ext4 -L pantopus-catalog /dev/THE_NEW_EMPTY_DISK
   ```

   ```bash
   sudo mkdir -p /var/lib/pantopus/business-catalog && echo 'LABEL=pantopus-catalog /var/lib/pantopus/business-catalog ext4 defaults,nofail 0 2' | sudo tee -a /etc/fstab && sudo mount -a && sudo chown 1000:1000 /var/lib/pantopus/business-catalog
   ```

6. Run the first build and read its summary. It takes about 2 hours 20 minutes.

   ```bash
   gh workflow run business-catalog.yml -R WangPantopus/amber-lattice-4729 --ref master -f publish=true
   ```

7. Release the backend again. A release picks up the new volume, and the server then takes the file within the hour.

## 2. Four free lists for the lawyer

They stay locked until cleared. We would show a business's name, type, city and registration number so its owner can find and claim it. Owners', officers' and agents' names are always thrown away, and home streets are never shown.

| List | What its pages say | Ask the lawyer |
| --- | --- | --- |
| [New York active corporations](https://data.ny.gov/d/n9v6-gdp6) (4.29 million rows) | The [terms](https://data.ny.gov/dataset/OPEN-NY-Terms-Of-Use/77gx-ii52) invite private-sector reuse with no approval or credit | Using it forms a contract: the state can revoke it or order us to stop showing it, we indemnify the state, and disputes go to Albany County. Acceptable? Does its no-bots line cover the data API? |
| [Oregon active businesses](https://data.oregon.gov/d/tckn-sxa6) (571,342) | [State law](https://oregon.public.law/statutes/ors_276a.368) puts published data in the public domain | Does the portal's own provider (Tyler Technologies) bind us to more? How do we honor home-address non-disclosure requests (ORS 192.445)? |
| [Florida corporations](https://dos.fl.gov/sunbiz/other-services/data-downloads/) | Free, "for informational purposes", as is. dos.fl.gov blocks automated readers, so the full page is unread | Read the live page. Any limit on commercial reuse or contacting owners? |
| [California contractors (CSLB)](https://www.cslb.ca.gov/onlineservices/dataportal/ContractorList) | No limit on the page | Civil Code 1798.60–61 restricts the commercial distribution of individuals' names and addresses by state agencies, with an exception for licensees. Does it reach us, and may we show sole owners' business names and phones? |

When they clear one, say which. For Florida, also set two GitHub secrets with the public login that dos.fl.gov shows, `FL_SUNBIZ_SFTP_USER` and `FL_SUNBIZ_SFTP_PASSWORD`. California's columns can only be seen by downloading the file, so its reader is written after it is cleared.

## 3. The Foursquare token

Make a free account at [Foursquare's Places Portal](https://docs.foursquare.com/data-products/docs/access-fsq-os-places), then:

```bash
gh secret set FSQ_PORTAL_TOKEN -R WangPantopus/amber-lattice-4729
```

Then ask for a test build: it shows how many places it adds before anything is published. The SAM.gov key waits.

## 4. The five paid lists: buy Minnesota, hold four

You approved five for about $360–560. Only Minnesota's price and terms check out.

| State | Approved as | Now | |
| --- | --- | --- | --- |
| Minnesota | $30 | $30 | **Buy.** Its agreement sets no limit on commercial use. Sign the Active Business Data form on [the state's page](https://www.sos.mn.gov/business-liens/business-liens-data/business-data-available/) and mail it with payment; the file goes to the email of your account on the state's business site |
| Wisconsin | about $45 | $40 | **Hold.** The listed fields have no business address and no company number, so most rows couldn't be placed or tied to anything |
| Ohio | $62.50 | "varies" | **Hold** until the state sends its price, contract and layout (Form 200) |
| Nevada | $125 | unconfirmed | **Hold.** Sales moved to a new system whose price I couldn't see; the old one may stop at September 2026 |
| Tennessee | $100–300 | **$1,000 plus a fee** | **Hold.** Over three times what you approved, for up to 0.9 points. (From search results: the state's page refuses automated readers.) |

Minnesota alone is worth up to 0.5 points. Send its file's column list (not the file) when it arrives, and its reader gets built.

## 5. Sole proprietors

Nothing to do: it ships with the apps. The link a customer sends and the "List your business" prompt need no setting.

# Mileage claims: gated release
Both flags are false on migration. The feature submits private, normalized odometer
photos paired with typed readings, a versioned estimate, and an independent admin
review. No tested claim, fuel price, vehicle, proof or cash voucher crosses lanes.
Photo bytes live in the restricted mileage schema and do not inherit app file
sharing. App responses are private and only reachable through active sessions. Do
not add these records to ordinary quote/customer snapshots. Confirm separate
authorized backup and restore of the mileage schema and evidence before live use.

## Final checks
1. Run the fictional database, payroll, and screen tests under tests/mileage168.
   Payroll test loads the existing migrations so it exercises actual draft saves,
   approval, issued statement data and the duplicate guard. No external service
   or real payroll data is used.
2. Check the latest payroll function definition and dependent schemas before running
   migrations. Verify the Supabase project has an approved restore path and stage
   on a branch or with both flags false. Do not overwrite newer app navigation.
3. Enable only TEST and check the real Business Manager URL /hr/mileage/test
   using approved fictional driver and administrator accounts on approved staff
   devices. Submit two separate synthetic files. Confirm both stored images are
   readable and not visible to another employee or signed-out caller. Verify
   round-trip, correction, cash printout, and that TEST has no payroll path.
4. Test linking to a fictional draft, finalization, and payslip in an isolated
   staging database, not an actual pay run. Link is to one specific open run for
   that employee; unlink must occur while draft and removes that exact entry.
   An approved or paid payroll record is not reopened or overwritten. A voided
   pay run retains the paid claim lock and emits a reconciliation audit event.
5. Confirm the existing reimbursement treatment with payroll practice. This
   release does not change base salary, commission, deduction or NIB definitions.
   Enable LIVE only after checks pass. Verify HR shows Mileage Claims for allowed
   staff and TEST data does not appear. Managers must set approved vehicle MPG
   and a verified dated pump price; never reuse a fictional rate in LIVE.
6. Roll back entry by turning both flags off. Keep already settled records
   unchanged. Pending linked payroll lines must be reviewed before removal.
   Do not remove the guard while any linked settlement exists.

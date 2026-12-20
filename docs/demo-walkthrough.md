# Meritly — End-to-End Operational Walkthrough

A fresh environment starts with **zero** donors, volunteers, shelters, collection centres, donations, or requirements. After initializing your administrator account via `scripts/create-admin.mjs`, follow this operational flow using registered accounts:

1. **Users register & Admin approves organizations**
   - Donor, Volunteer, Collection Manager, and Shelter Manager register via `/register`.
   - Admin logs in (`/login`), approves the Collection Manager and Shelter Manager under **Administration**, and verifies their registered Collection Centre and Shelter.
2. **Donor registers 100 blankets with doorstep address**
   - Open **Donations** -> **Register Donation**.
   - Choose `BLANKETS`, quantity `100`, workflow `Doorstep Pickup -> Volunteer -> Shelter (Direct)`, enter the pickup address (or select a saved address), and submit.
3. **Shelter requests 70 blankets**
   - Open **Shelter Needs** -> **Submit Requirement** for `70` blankets with `CRITICAL` urgency.
4. **Intelligent Matching allocates 70 blankets**
   - Donor clicks **Match Shelters** (or Admin runs **Generate Recommendations** under **Allocations**) -> sees `70` recommended for the shelter and `30` fallback to nearest centre.
   - Confirm `70` blankets -> donor reservation becomes `70/100` (`30` remain pledged), shelter becomes `ALLOCATED`, and a delivery task (`AVAILABLE`) is created.
5. **Concurrent Volunteer Claim Prevention**
   - Volunteers open **Delivery Tasks -> Nearby Matching Runs** (donor street & phone are redacted).
   - If two volunteers click **Claim Task** simultaneously, DynamoDB conditional writes accept exactly one (`200 OK`) and return `409 Conflict` to the other.
   - Only the winning volunteer now sees the full doorstep address and phone number.
6. **Pickup OTP Verification**
   - Donor clicks **Pickup OTP** on their donation card to read the 6-digit OTP.
   - Volunteer enters the OTP, records `70` collected blankets, clicks **Verify Collection** -> stock moves to `IN_TRANSIT`.
7. **Shelter Delivery Confirmation & Live Analytics**
   - Volunteer clicks **Start Transit**.
   - Shelter manager clicks **Confirm Receipt** on **Delivery Tasks**, enters the displayed Destination Receipt OTP and `70` received items, and clicks **Confirm Delivery Atomically**.
   - Shelter requirement status becomes `FULFILLED`, donor receives an in-app notification, donor info is redacted again from the volunteer's completed task, and **Analytics** displays `70` delivered items and updated fulfilment percentage.

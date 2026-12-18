"use client";
import { useUser } from "@/components/Shell";
import Admin from "@/components/views/Admin";
import Customer from "@/components/views/Customer";
import Dispatcher from "@/components/views/Dispatcher";
import Driver from "@/components/views/Driver";
import Warehouse from "@/components/views/Warehouse";

export default function Home() {
  const u = useUser();
  switch (u.role) {
    case "dispatcher": return <Dispatcher />;
    case "driver": return <Driver />;
    case "warehouse": return <Warehouse />;
    case "customer": return <Customer />;
    case "admin": return <Admin />;
  }
}
